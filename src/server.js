import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { RanxeApiError, RanxeClient, generateClientRef } from "./client.js";
import {
  normalizeImageModelList,
  normalizeVideoModelList,
  quoteImage,
  quoteVideo,
  quoteVoice,
  summarizeVideoModel,
} from "./quote.js";
import { sanitizeErrorMessage, sanitizeVoiceItem, stripSensitiveFields } from "./sanitize.js";

function jsonResult(data, isError = false) {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(stripSensitiveFields(data), null, 2),
      },
    ],
    isError,
  };
}

function errorResult(err, client) {
  if (err instanceof RanxeApiError) {
    return jsonResult(
      {
        error: err.code || "api_error",
        status: err.status || 0,
        message: sanitizeErrorMessage(err.message, client?.apiKey),
        details: err.body || undefined,
      },
      true
    );
  }
  return jsonResult(
    {
      error: "internal_error",
      message: sanitizeErrorMessage(err?.message || String(err), client?.apiKey),
    },
    true
  );
}

export function createRanxeMcpServer(options = {}) {
  const client = options.client || new RanxeClient(options);
  const server = new McpServer({
    name: "ranxe-studio",
    version: "1.0.7",
  });

  // 1. Account & concurrency status
  server.registerTool(
    "ranxe_account_status",
    {
      title: "Check Ranxe Account Status",
      description:
        "Check Ranxe Studio service health, wallet balance (VND), active concurrent jobs, concurrency limit, and sandbox status.",
      inputSchema: {
        include_health: z.boolean().optional().default(false).describe("Also verify /healthz endpoint."),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ include_health }) => {
      try {
        const me = await client.getMe();
        const availableSlots = Math.max(
          0,
          Number(me.max_concurrent_orders || 20) - Number(me.active_orders || 0)
        );
        const out = {
          user_id: me.user_id,
          account_type: me.account_type || "standard",
          balance_vnd: me.balance,
          min_balance_vnd: me.min_balance,
          can_create: Boolean(me.can_create),
          active_orders: me.active_orders,
          max_concurrent_orders: me.max_concurrent_orders,
          available_slots: availableSlots,
          max_items_per_batch: me.max_items_per_call,
          sandbox: Boolean(me.sandbox),
        };
        if (me.off_peak_available) {
          out.off_peak_available = true;
          if (Array.isArray(me.off_peak_models)) {
            out.off_peak_models = me.off_peak_models;
          }
        }
        if (include_health) {
          out.health = await client.getHealth();
        }
        return jsonResult(out);
      } catch (err) {
        return errorResult(err, client);
      }
    }
  );

  // 2. List & filter models / voices
  server.registerTool(
    "ranxe_list_models",
    {
      title: "List Ranxe Video, Image & Voice Catalog",
      description:
        "Browse available Ranxe Studio capabilities, constraints, pricing ranges, and AI voices. Supports filtering by kind, language, search query, popularity, and max price.",
      inputSchema: {
        kind: z
          .enum(["all", "video", "image", "voice"])
          .optional()
          .default("all")
          .describe("Filter catalog category: all, video, image, or voice."),
        language: z
          .enum(["all", "vi", "en"])
          .optional()
          .default("all")
          .describe("Language filter for voices (vi, en, all)."),
        query: z
          .string()
          .optional()
          .describe("Case-insensitive search keyword for model name or voice name/region/category."),
        popular_only: z
          .boolean()
          .optional()
          .default(false)
          .describe("When listing voices, return only popular voices."),
        max_price_vnd: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("Optional filter for video/image models whose starting price is <= this VND amount."),
        refresh: z
          .boolean()
          .optional()
          .default(false)
          .describe("Bypass the 15-second catalog cache and fetch fresh data."),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ kind, language, query, popular_only, max_price_vnd, refresh }) => {
      try {
        const [modelsData, pricesData] = await Promise.all([
          client.getModels({ refresh }),
          client.apiKey ? client.getPrices({ refresh }).catch(() => null) : Promise.resolve(null),
        ]);
        const videoCatalog = pricesData?.video_models
          ? { models: pricesData.video_models, ratios: modelsData.ratios }
          : modelsData;
        const q = String(query || "").trim().toLowerCase();
        const out = {
          currency: "VND",
          usd_vnd_rate: pricesData?.usd_vnd_rate || modelsData.usd_vnd_rate,
          default_ratios: modelsData.ratios || [],
        };
        if (pricesData?.account_type) {
          out.account_type = pricesData.account_type;
        }
        if (typeof pricesData?.discount_pct === "number") {
          out.discount_pct = pricesData.discount_pct;
        }
        if (pricesData?.model_discounts) {
          out.model_discounts = pricesData.model_discounts;
        }

        if (kind === "all" || kind === "video") {
          let videos = normalizeVideoModelList(videoCatalog).map(summarizeVideoModel);
          if (q) videos = videos.filter((v) => v.model.toLowerCase().includes(q));
          if (max_price_vnd) {
            videos = videos.filter((v) => v.min_price_vnd !== null && v.min_price_vnd <= max_price_vnd);
          }
          out.video_models = videos;
        }

        if (kind === "all" || kind === "image") {
          const maxRefImgs = Number(modelsData.image_max_images || 10);
          let images = normalizeImageModelList(modelsData).map((m) => ({
            model: m.model,
            price_vnd: m.price,
            max_n: 4,
            max_ref_images: maxRefImgs,
          }));
          if (q) images = images.filter((im) => im.model.toLowerCase().includes(q));
          if (max_price_vnd) {
            images = images.filter((im) => im.price_vnd <= max_price_vnd);
          }
          out.image_models = images;
        }

        if (kind === "all" || kind === "voice") {
          let voices = (modelsData.tts_voices || []).map(sanitizeVoiceItem);
          if (language && language !== "all") {
            voices = voices.filter(
              (v) =>
                v.language === language ||
                (Array.isArray(v.supported_languages) && v.supported_languages.includes(language))
            );
          }
          if (popular_only) {
            voices = voices.filter((v) => v.is_popular);
          }
          if (q) {
            voices = voices.filter((v) =>
              [v.voice_id, v.name, v.region, v.category, v.gender, v.description]
                .filter(Boolean)
                .some((f) => String(f).toLowerCase().includes(q))
            );
          }
          out.voices_count = voices.length;
          out.voices = voices;
        }

        return jsonResult(out);
      } catch (err) {
        return errorResult(err, client);
      }
    }
  );

  // 3. Pre-flight quote & compatibility validator
  server.registerTool(
    "ranxe_quote_cost",
    {
      title: "Quote Cost & Validate Parameters",
      description:
        "Validate generation parameters and calculate exact VND cost before spending balance. Also checks wallet affordability when RANXE_API_KEY is configured.",
      inputSchema: {
        kind: z.enum(["video", "image", "voice"]).describe("Job type to quote."),
        model: z.string().optional().describe("Model name (for video or image). Defaults to first available model."),
        duration: z.number().int().optional().default(5).describe("Video duration in seconds."),
        resolution: z
          .number()
          .int()
          .optional()
          .default(720)
          .describe("Video resolution: 480, 720, 1080, 2048 (2K), or 2160 (4K, model-dependent)."),
        ratio: z
          .string()
          .optional()
          .describe("Aspect ratio (defaults to 9:16 for video, 1:1 for image)."),
        speed: z.enum(["fast", "hd"]).optional().default("fast").describe("Video server tier: fast or hd."),
        audio: z.boolean().optional().default(true).describe("Include generated audio (true/false) for video quote."),
        image_mode: z
          .enum(["reference", "first_frame", "first_last"])
          .optional()
          .default("reference")
          .describe("Video image usage mode."),
        image_count: z.number().int().min(0).optional().default(0).describe("Number of reference images."),
        video_count: z.number().int().min(0).optional().default(0).describe("Number of reference videos."),
        audio_count: z.number().int().min(0).optional().default(0).describe("Number of reference audios."),
        count: z.number().int().min(1).max(100).optional().default(1).describe("Number of video items (batch size)."),
        off_peak: z.boolean().optional().default(false).describe("Optional lower-price / longer-wait execution mode when off_peak_available=true on ranxe_account_status."),
        n: z.number().int().min(1).max(4).optional().default(1).describe("Number of images per image job (1-4)."),
        text: z.string().optional().describe("Voice text to estimate character count & cost."),
        char_count: z.number().int().min(1).optional().describe("Explicit character count for voice quote."),
        speaker_id: z.string().optional().describe("Voice ID to verify availability."),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      try {
        const modelsData = await client.getModels({ refresh: true });
        let pricesData = null;
        let meData = null;
        if (client.apiKey) {
          [pricesData, meData] = await Promise.all([
            client.getPrices({ refresh: true }).catch(() => null),
            client.getMe().catch(() => null),
          ]);
        }

        let quote;
        if (args.kind === "video") {
          const videoRatio = args.ratio || "9:16";
          quote = quoteVideo({
            modelsPayload: pricesData
              ? {
                  models: pricesData.video_models,
                  ratios: modelsData.ratios,
                  video_ref_mins_by_res: pricesData.video_ref_mins_by_res,
                }
              : modelsData,
            model: args.model,
            duration: args.duration,
            resolution: args.resolution,
            ratio: videoRatio,
            speed: args.speed,
            audio: args.audio,
            imageMode: args.image_mode,
            imageCount: args.image_count,
            videoCount: args.video_count,
            audioCount: args.audio_count,
            count: args.count,
          });
          if (client.apiKey && quote.validation_errors.length === 0) {
            let liveQuote = null;
            let liveQuoteErr = null;
            try {
              const quotePayload = {
                model: quote.model,
                resolution: args.resolution,
                duration: args.duration,
                ratio: videoRatio,
                speed: args.speed,
                audio: args.audio,
                image_mode: quote.image_mode || args.image_mode,
                image_count: args.image_count,
                video_count: args.video_count,
                audio_count: args.audio_count,
              };
              if (args.off_peak) {
                quotePayload.off_peak = true;
              }
              liveQuote = await client.quoteVideoServer(quotePayload);
            } catch (qErr) {
              if (args.off_peak && qErr instanceof RanxeApiError && (qErr.status === 403 || qErr.status === 409)) {
                liveQuoteErr = qErr;
              }
            }
            if (liveQuoteErr) {
              return errorResult(liveQuoteErr, client);
            }
            if (liveQuote && typeof liveQuote.supported === "boolean") {
              const qty = Math.max(1, Number(args.count) || 1);
              quote.supported = liveQuote.supported;
              if (liveQuote.off_peak) quote.off_peak = true;
              quote.unit_price_vnd = Number(liveQuote.unit_price || 0);
              quote.total_price_vnd = quote.unit_price_vnd * qty;
              quote.expected_unit_price = liveQuote.supported && quote.unit_price_vnd > 0 ? quote.unit_price_vnd : null;
              if (typeof liveQuote.base_price === "number") quote.base_price_vnd = liveQuote.base_price;
              if (typeof liveQuote.discount_pct === "number") quote.discount_pct = liveQuote.discount_pct;
              if (typeof liveQuote.pricing_version === "number") quote.pricing_version = liveQuote.pricing_version;
              if (typeof liveQuote.supports_first_frame === "boolean") {
                quote.supports_first_frame = liveQuote.supports_first_frame;
              }
              if (liveQuote.first_frame_reason) quote.first_frame_reason = liveQuote.first_frame_reason;
              if (typeof liveQuote.max_prompt_chars === "number" && liveQuote.max_prompt_chars > 0) {
                quote.max_prompt_chars = liveQuote.max_prompt_chars;
              }
              if (typeof liveQuote.max_prompt_bytes === "number" && liveQuote.max_prompt_bytes > 0) {
                quote.max_prompt_bytes = liveQuote.max_prompt_bytes;
              }
              if (!liveQuote.supported && quote.validation_errors.length === 0) {
                quote.validation_errors.push(
                  liveQuote.first_frame_reason || "Configuration is currently unsupported by live server routing."
                );
              }
            }
          }
        } else if (args.kind === "image") {
          quote = quoteImage({
            modelsPayload: modelsData,
            pricesPayload: pricesData,
            model: args.model,
            n: args.n,
            ratio: args.ratio || "1:1",
            imageCount: args.image_count,
          });
        } else {
          quote = quoteVoice({
            pricesPayload: pricesData,
            modelsPayload: modelsData,
            text: args.text,
            charCount: args.char_count,
            speakerId: args.speaker_id,
          });
        }

        if (meData) {
          const bal = Number(meData.balance || 0);
          quote.balance_vnd = bal;
          quote.can_afford = Boolean(meData.sandbox) || bal >= quote.total_price_vnd;
          quote.shortfall_vnd = meData.sandbox ? 0 : Math.max(0, quote.total_price_vnd - bal);
          quote.active_orders = meData.active_orders;
          quote.max_concurrent_orders = meData.max_concurrent_orders;
          quote.sandbox = Boolean(meData.sandbox);
        }

        return jsonResult(quote);
      } catch (err) {
        return errorResult(err, client);
      }
    }
  );

  // 4. Create single video
  server.registerTool(
    "ranxe_create_video",
    {
      title: "Create AI Video",
      description:
        "Submit a single AI video generation job. Accepts public URLs, data URIs, or local file paths for reference images/videos/audios. Supports idempotency (client_ref), price lock, optional polling until completion, and direct MP4 download.",
      inputSchema: {
        prompt: z.string().min(1).max(20000).describe("Detailed scene prompt. Reference images/videos/audio as @Image1, @Video1, @Audio1."),
        model: z.string().optional().describe("Exact model name from ranxe_list_models. Defaults to first available video model."),
        duration: z.number().int().min(1).max(60).optional().default(5).describe("Duration in seconds."),
        resolution: z
          .number()
          .int()
          .optional()
          .default(720)
          .describe("Resolution: 480, 720, 1080, 2048 (2K), or 2160 (4K, model-dependent)."),
        ratio: z.string().optional().default("9:16").describe("Aspect ratio: auto, 1:1, 4:3, 3:4, 16:9, 9:16, 21:9."),
        speed: z.enum(["fast", "hd"]).optional().default("fast").describe("Server tier: fast (standard) or hd (ultra)."),
        audio: z.boolean().optional().default(true).describe("Include generated audio (true/false)."),
        image_mode: z
          .enum(["reference", "first_frame", "first_last"])
          .optional()
          .default("reference")
          .describe("How reference images are used."),
        images: z.array(z.string()).max(50).optional().default([]).describe("Reference images: public http(s) URLs, data URIs, or local file paths (up to 50 depending on model)."),
        videos: z.array(z.string()).max(10).optional().default([]).describe("Reference videos: public http(s) URLs, data URIs, or local file paths."),
        audios: z.array(z.string()).max(10).optional().default([]).describe("Reference audio: public http(s) URLs, data URIs, or local file paths."),
        client_ref: z.string().optional().describe("Idempotency key to prevent duplicate charges on retries."),
        expected_unit_price: z.number().int().positive().optional().describe("Optional VND price lock; rejects if server price changed."),
        off_peak: z.boolean().optional().default(false).describe("Optional lower-price / longer-wait execution mode when off_peak_available=true on ranxe_account_status."),
        validate_before_send: z.boolean().optional().default(true).describe("Validate parameters against live catalog before submitting."),
        wait_for_completion: z.boolean().optional().default(false).describe("Poll until completed/failed/cancelled."),
        timeout_seconds: z.number().int().min(10).max(900).optional().default(300).describe("Max seconds to wait if wait_for_completion=true."),
        save_to: z.string().optional().describe("Optional local file path or directory to save MP4 when wait_for_completion=true."),
      },
      annotations: { idempotentHint: true },
    },
    async (args) => {
      try {
        const [modelsData, pricesData] = await Promise.all([
          client.getModels(),
          client.apiKey ? client.getPrices().catch(() => null) : Promise.resolve(null),
        ]);
        const videoCatalog = pricesData?.video_models
          ? {
              models: pricesData.video_models,
              ratios: modelsData.ratios,
              video_ref_mins_by_res: pricesData.video_ref_mins_by_res,
            }
          : modelsData;
        const available = normalizeVideoModelList(videoCatalog);
        const chosenModel = args.model || available[0]?.model;
        let effectiveImageMode = args.image_mode;

        if (args.validate_before_send) {
          const check = quoteVideo({
            modelsPayload: videoCatalog,
            model: chosenModel,
            prompt: args.prompt,
            duration: args.duration,
            resolution: args.resolution,
            ratio: args.ratio,
            speed: args.speed,
            audio: args.audio,
            imageMode: args.image_mode,
            imageCount: args.images.length,
            videoCount: args.videos.length,
            audioCount: args.audios.length,
          });
          if (!check.supported) {
            return jsonResult(
              {
                error: "validation_failed",
                message: check.validation_errors.join(" "),
                validation_errors: check.validation_errors,
              },
              true
            );
          }
          effectiveImageMode = check.image_mode || effectiveImageMode;
        }

        const payload = {
          prompt: args.prompt,
          model: chosenModel,
          duration: args.duration,
          resolution: args.resolution,
          ratio: args.ratio,
          speed: args.speed,
          audio: args.audio,
          image_mode: effectiveImageMode,
          images: args.images,
          videos: args.videos,
          audios: args.audios,
          client_ref: args.client_ref || generateClientRef("vid"),
        };
        if (args.expected_unit_price !== undefined) {
          payload.expected_unit_price = args.expected_unit_price;
        }
        if (args.off_peak) {
          payload.off_peak = true;
        }

        const created = await client.createVideo(payload);
        if (!args.wait_for_completion) {
          return jsonResult(created);
        }

        const waited = await client.waitForJob(() => client.getVideo(created.id), {
          intervalMs: 5000,
          timeoutMs: args.timeout_seconds * 1000,
        });
        const result = client.enrichJobMediaUrls({
          ...created,
          ...waited.job,
          timed_out: waited.timed_out,
        });

        if (!waited.timed_out && waited.job?.status === "completed" && (args.save_to || client.outputDir)) {
          const dl = await client.downloadFromJob({
            kind: "video",
            id: waited.job.id,
            fileUrl: waited.job.file,
            saveTo: args.save_to,
            extFallback: ".mp4",
          });
          result.saved_path = dl.saved_path;
          result.bytes = dl.bytes;
        }

        return jsonResult(result, waited.job?.status === "failed");
      } catch (err) {
        return errorResult(err, client);
      }
    }
  );

  // 5. Batch create videos
  server.registerTool(
    "ranxe_create_video_batch",
    {
      title: "Batch Create AI Videos",
      description:
        "Submit up to 100 video jobs in a single batch (max 10 in sandbox) with optional pre-flight cost cap and automatic idempotency prefixes.",
      inputSchema: {
        items: z
          .array(
            z.object({
              prompt: z.string().min(1).max(20000),
              model: z.string().optional(),
              duration: z.number().int().optional(),
              resolution: z.number().int().optional(),
              ratio: z.string().optional(),
              speed: z.enum(["fast", "hd"]).optional(),
              audio: z.boolean().optional(),
              image_mode: z.enum(["reference", "first_frame", "first_last"]).optional(),
              images: z.array(z.string()).max(50).optional(),
              videos: z.array(z.string()).max(10).optional(),
              audios: z.array(z.string()).max(10).optional(),
              client_ref: z.string().optional(),
              expected_unit_price: z.number().int().positive().optional(),
              off_peak: z.boolean().optional(),
            })
          )
          .min(1)
          .max(100)
          .describe("List of 1-100 video job definitions."),
        default_model: z.string().optional().describe("Fallback model for items omitting model."),
        off_peak: z.boolean().optional().default(false).describe("Optional lower-price / longer-wait mode default for batch items (when off_peak_available=true on ranxe_account_status)."),
        auto_client_ref_prefix: z.string().optional().describe("Auto-assign client_ref like '<prefix>-001' when omitted."),
        max_total_cost_vnd: z.number().int().positive().optional().describe("Safety budget cap: abort before submitting if estimated total exceeds this VND amount."),
        wait_for_completion: z.boolean().optional().default(false).describe("Optional: wait for all submitted jobs to finish."),
        timeout_seconds: z.number().int().min(10).max(900).optional().default(300).describe("Max seconds to wait if wait_for_completion=true."),
        save_to: z.string().optional().describe("Optional directory to download completed MP4s when wait_for_completion=true."),
      },
      annotations: { idempotentHint: false },
    },
    async ({ items, default_model, off_peak, auto_client_ref_prefix, max_total_cost_vnd, wait_for_completion, timeout_seconds, save_to }) => {
      try {
        const [modelsData, pricesData] = await Promise.all([
          client.getModels(),
          client.apiKey ? client.getPrices().catch(() => null) : Promise.resolve(null),
        ]);
        const videoCatalog = pricesData?.video_models
          ? {
              models: pricesData.video_models,
              ratios: modelsData.ratios,
              video_ref_mins_by_res: pricesData.video_ref_mins_by_res,
            }
          : modelsData;
        const available = normalizeVideoModelList(videoCatalog);
        const fallbackModel = default_model || available[0]?.model;
        const prefix = auto_client_ref_prefix || `batch-${Date.now().toString(36)}`;

        let estimatedTotal = 0;
        const offPeakQuoteCache = new Map();
        const prepared = [];
        for (let i = 0; i < items.length; i++) {
          const raw = items[i];
          const useOffPeak = raw.off_peak !== undefined ? Boolean(raw.off_peak) : Boolean(off_peak);
          const item = {
            duration: 5,
            resolution: 720,
            ratio: "9:16",
            speed: "fast",
            audio: true,
            image_mode: "reference",
            ...raw,
            model: raw.model || fallbackModel,
            client_ref: raw.client_ref || `${prefix}-${String(i + 1).padStart(3, "0")}`,
          };
          if (useOffPeak) {
            item.off_peak = true;
          } else {
            delete item.off_peak;
          }
          const check = quoteVideo({
            modelsPayload: videoCatalog,
            model: item.model,
            duration: item.duration,
            resolution: item.resolution,
            ratio: item.ratio,
            speed: item.speed,
            audio: item.audio,
            imageMode: item.image_mode,
            imageCount: item.images?.length || 0,
            videoCount: item.videos?.length || 0,
            audioCount: item.audios?.length || 0,
          });
          if (!check.supported) {
            return jsonResult(
              {
                error: "batch_validation_failed",
                item_index: i,
                message: `Item #${i}: ${check.validation_errors.join(" ")}`,
                validation_errors: check.validation_errors,
              },
              true
            );
          }
          item.image_mode = check.image_mode || item.image_mode;
          let itemPrice = check.unit_price_vnd;
          if (useOffPeak && client.apiKey) {
            const cacheKey = JSON.stringify([
              item.model,
              item.resolution,
              item.duration,
              item.ratio,
              item.speed,
              Boolean(item.audio),
              item.image_mode,
              item.images?.length || 0,
              item.videos?.length || 0,
              item.audios?.length || 0,
            ]);
            if (!offPeakQuoteCache.has(cacheKey)) {
              const live = await client.quoteVideoServer({
                model: item.model,
                resolution: item.resolution,
                duration: item.duration,
                ratio: item.ratio,
                speed: item.speed,
                audio: Boolean(item.audio),
                image_mode: item.image_mode,
                image_count: item.images?.length || 0,
                video_count: item.videos?.length || 0,
                audio_count: item.audios?.length || 0,
                off_peak: true,
              });
              offPeakQuoteCache.set(cacheKey, live);
            }
            const live = offPeakQuoteCache.get(cacheKey);
            if (!live?.supported) {
              return jsonResult(
                {
                  error: "batch_validation_failed",
                  item_index: i,
                  message: `Item #${i}: ${live?.first_frame_reason || "Configuration is currently unsupported in off-peak mode."}`,
                },
                true
              );
            }
            itemPrice = Number(live.unit_price || itemPrice);
          }
          estimatedTotal += itemPrice;
          prepared.push(item);
        }

        if (max_total_cost_vnd !== undefined && estimatedTotal > max_total_cost_vnd) {
          return jsonResult(
            {
              error: "budget_cap_exceeded",
              estimated_total_vnd: estimatedTotal,
              max_total_cost_vnd,
              message: `Estimated batch cost (${estimatedTotal} VND) exceeds max_total_cost_vnd (${max_total_cost_vnd} VND).`,
            },
            true
          );
        }

        const res = await client.createVideoBatch(prepared);
        const submittedItems = (res.items || []).filter((it) => it.id && !it.error);
        if (!wait_for_completion || submittedItems.length === 0) {
          return jsonResult({
            estimated_total_vnd: estimatedTotal,
            submitted_count: submittedItems.length,
            ...res,
          });
        }

        const deadlineMs = timeout_seconds * 1000;
        const started = Date.now();
        const completedResults = await Promise.all(
          submittedItems.map(async (it) => {
            const remaining = Math.max(1000, deadlineMs - (Date.now() - started));
            const waited = await client.waitForJob(() => client.getVideo(it.id), {
              intervalMs: 5000,
              timeoutMs: remaining,
            });
            const enriched = client.enrichJobMediaUrls({
              ...it,
              ...waited.job,
              timed_out: waited.timed_out,
            });
            if (!waited.timed_out && waited.job?.status === "completed" && (save_to || client.outputDir)) {
              const dl = await client.downloadFromJob({
                kind: "video",
                id: waited.job.id,
                fileUrl: waited.job.file,
                saveTo: save_to,
                extFallback: ".mp4",
              });
              enriched.saved_path = dl.saved_path;
              enriched.bytes = dl.bytes;
            }
            return enriched;
          })
        );

        const failedItems = (res.items || []).filter((it) => it.error);
        return jsonResult({
          estimated_total_vnd: estimatedTotal,
          submitted_count: submittedItems.length,
          balance: res.balance,
          items: [...completedResults, ...failedItems],
        });
      } catch (err) {
        return errorResult(err, client);
      }
    }
  );

  // 6. Get video status (+ optional wait & download)
  server.registerTool(
    "ranxe_get_video",
    {
      title: "Get Video Job Status",
      description:
        "Inspect video job progress and output URL, optionally wait until completion, and download the MP4 to disk.",
      inputSchema: {
        id: z.string().min(1).describe("Video job ID (e.g. ord_...)."),
        wait_for_completion: z.boolean().optional().default(false).describe("Poll until finished."),
        timeout_seconds: z.number().int().min(10).max(900).optional().default(300),
        save_to: z.string().optional().describe("Optional local file path or directory to save MP4 when completed."),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ id, wait_for_completion, timeout_seconds, save_to }) => {
      try {
        let job;
        let timedOut = false;
        if (wait_for_completion) {
          const waited = await client.waitForJob(() => client.getVideo(id), {
            intervalMs: 5000,
            timeoutMs: timeout_seconds * 1000,
          });
          job = waited.job;
          timedOut = waited.timed_out;
        } else {
          job = await client.getVideo(id);
        }

        const out = client.enrichJobMediaUrls({ ...job, timed_out: timedOut });
        if (job?.status === "completed" && (save_to || client.outputDir)) {
          const dl = await client.downloadFromJob({
            kind: "video",
            id: job.id,
            fileUrl: job.file,
            saveTo: save_to,
            extFallback: ".mp4",
          });
          out.saved_path = dl.saved_path;
          out.bytes = dl.bytes;
        }
        return jsonResult(out, job?.status === "failed");
      } catch (err) {
        return errorResult(err, client);
      }
    }
  );

  // 7. List video jobs
  server.registerTool(
    "ranxe_list_videos",
    {
      title: "List Video Jobs",
      description: "List your recent AI video jobs with status, progress, price, and output file links.",
      inputSchema: {
        status: z.enum(["completed"]).optional().describe("Optional status filter ('completed')."),
        limit: z.number().int().min(1).max(50).optional().default(20),
        offset: z.number().int().min(0).optional().default(0),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ status, limit, offset }) => {
      try {
        const res = await client.listVideos({ status, limit, offset });
        if (Array.isArray(res?.items)) {
          res.items = res.items.map((it) => client.enrichJobMediaUrls(it));
        }
        return jsonResult(res);
      } catch (err) {
        return errorResult(err, client);
      }
    }
  );

  // 8. Cancel queued video
  server.registerTool(
    "ranxe_cancel_video",
    {
      title: "Cancel Queued Video Job",
      description: "Cancel a video job that is still in 'queued' status and automatically refund the price to your wallet.",
      inputSchema: {
        id: z.string().min(1).describe("Video job ID to cancel."),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ id }) => {
      try {
        return jsonResult(await client.cancelVideo(id));
      } catch (err) {
        return errorResult(err, client);
      }
    }
  );

  // 9. Create image
  server.registerTool(
    "ranxe_create_image",
    {
      title: "Create AI Image",
      description:
        "Generate 1–4 AI images from a prompt or edit using up to 10 reference images (public URLs, data URIs, or local file paths). Optionally waits and saves images locally.",
      inputSchema: {
        prompt: z.string().min(1).max(4000).describe("Image description or edit instructions."),
        model: z.string().optional().describe("Exact image model from ranxe_list_models. Defaults to first available image model."),
        n: z.number().int().min(1).max(4).optional().default(1).describe("Number of images to generate (1–4)."),
        ratio: z.string().optional().default("1:1").describe("Aspect ratio: 1:1, 16:9, 9:16, 4:3, 3:4, 3:2, 2:3, 21:9."),
        images: z.array(z.string()).max(14).optional().default([]).describe("Optional reference images (URLs, data URIs, or local file paths)."),
        wait_for_completion: z.boolean().optional().default(true).describe("Poll until image generation finishes."),
        timeout_seconds: z.number().int().min(10).max(300).optional().default(90),
        save_to: z.string().optional().describe("Optional directory or file path to download generated image(s)."),
      },
    },
    async (args) => {
      try {
        const modelsData = await client.getModels();
        const imageModels = normalizeImageModelList(modelsData);
        const chosenModel = args.model || imageModels[0]?.model;
        const check = quoteImage({
          modelsPayload: modelsData,
          model: chosenModel,
          n: args.n,
          ratio: args.ratio,
          imageCount: args.images.length,
        });
        if (!check.supported) {
          return jsonResult(
            {
              error: "validation_failed",
              message: check.validation_errors.join(" "),
              validation_errors: check.validation_errors,
            },
            true
          );
        }

        const created = await client.createImage({
          prompt: args.prompt,
          model: chosenModel,
          n: args.n,
          ratio: args.ratio,
          images: args.images,
        });

        if (!args.wait_for_completion) {
          return jsonResult(created);
        }

        const waited = await client.waitForJob(() => client.getImage(created.id), {
          intervalMs: 4000,
          timeoutMs: args.timeout_seconds * 1000,
        });
        const out = client.enrichJobMediaUrls({
          ...created,
          ...waited.job,
          timed_out: waited.timed_out,
        });

        if (!waited.timed_out && waited.job?.status === "completed" && (args.save_to || client.outputDir)) {
          const files = waited.job.files || [];
          const saved = [];
          for (let i = 0; i < files.length; i++) {
            const dl = await client.downloadFromJob({
              kind: "image",
              id: waited.job.id,
              fileUrl: files[i],
              saveTo: args.save_to,
              index: i,
              extFallback: ".webp",
            });
            saved.push(dl);
          }
          out.saved_files = saved;
        }

        return jsonResult(out, waited.job?.status === "failed");
      } catch (err) {
        return errorResult(err, client);
      }
    }
  );

  // 10. Get image job
  server.registerTool(
    "ranxe_get_image",
    {
      title: "Get Image Job Status",
      description: "Check status of an image job, optionally wait until finished, and download the generated image files.",
      inputSchema: {
        id: z.string().min(1).describe("Image job ID (e.g. img_...)."),
        wait_for_completion: z.boolean().optional().default(false),
        timeout_seconds: z.number().int().min(10).max(300).optional().default(90),
        save_to: z.string().optional().describe("Optional directory or file path to download image(s)."),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ id, wait_for_completion, timeout_seconds, save_to }) => {
      try {
        let job;
        let timedOut = false;
        if (wait_for_completion) {
          const waited = await client.waitForJob(() => client.getImage(id), {
            intervalMs: 4000,
            timeoutMs: timeout_seconds * 1000,
          });
          job = waited.job;
          timedOut = waited.timed_out;
        } else {
          job = await client.getImage(id);
        }

        const out = client.enrichJobMediaUrls({ ...job, timed_out: timedOut });
        if (job?.status === "completed" && (save_to || client.outputDir)) {
          const files = job.files || [];
          const saved = [];
          for (let i = 0; i < files.length; i++) {
            saved.push(
              await client.downloadFromJob({
                kind: "image",
                id: job.id,
                fileUrl: files[i],
                saveTo: save_to,
                index: i,
                extFallback: ".webp",
              })
            );
          }
          out.saved_files = saved;
        }
        return jsonResult(out, job?.status === "failed");
      } catch (err) {
        return errorResult(err, client);
      }
    }
  );

  // 11. List image jobs
  server.registerTool(
    "ranxe_list_images",
    {
      title: "List Image Jobs",
      description: "List your recent AI image jobs with status and output URLs.",
      inputSchema: {
        limit: z.number().int().min(1).max(50).optional().default(12),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ limit }) => {
      try {
        const res = await client.listImages({ limit });
        if (Array.isArray(res?.items)) {
          res.items = res.items.map((it) => client.enrichJobMediaUrls(it));
        }
        return jsonResult(res);
      } catch (err) {
        return errorResult(err, client);
      }
    }
  );

  // 12. Create voice (TTS)
  server.registerTool(
    "ranxe_create_voice",
    {
      title: "Create AI Voiceover",
      description:
        "Synthesize natural Vietnamese (3 regions) or English speech from text using a voice_id from ranxe_list_models(kind='voice'). Supports speed (0.5–2.0), MP3/WAV, optional polling, and local download.",
      inputSchema: {
        text: z.string().min(1).max(50000).describe("Text to speak (up to 50,000 characters)."),
        speaker_id: z.string().min(1).describe("Voice ID from ranxe_list_models(kind='voice')."),
        speed: z.number().min(0.5).max(2.0).optional().default(1.0).describe("Speech speed multiplier (0.5 to 2.0)."),
        audio_type: z.enum(["mp3", "wav"]).optional().default("mp3").describe("Output audio format."),
        desc: z.string().max(200).optional().describe("Optional style/emotion note (max 200 chars)."),
        wait_for_completion: z.boolean().optional().default(true).describe("Poll until audio file is ready."),
        timeout_seconds: z.number().int().min(10).max(300).optional().default(90),
        save_to: z.string().optional().describe("Optional local file path or directory to save audio."),
      },
    },
    async (args) => {
      try {
        const modelsData = await client.getModels();
        const voices = modelsData.tts_voices || [];
        if (voices.length > 0 && !voices.some((v) => v.id === args.speaker_id)) {
          const suggestions = voices
            .slice(0, 6)
            .map((v) => `${v.id} (${v.name})`)
            .join(", ");
          return jsonResult(
            {
              error: "bad_voice",
              message: `Unknown speaker_id "${args.speaker_id}". Call ranxe_list_models(kind="voice") to browse all voices. Examples: ${suggestions}`,
            },
            true
          );
        }

        const created = await client.createVoice({
          text: args.text,
          speaker_id: args.speaker_id,
          speed: args.speed,
          audio_type: args.audio_type,
          desc: args.desc,
        });

        if (!args.wait_for_completion) {
          return jsonResult(created);
        }

        try {
          const waited = await client.waitForJob(() => client.getVoice(created.id), {
            intervalMs: 3000,
            timeoutMs: args.timeout_seconds * 1000,
          });
          const out = client.enrichJobMediaUrls({ ...created, ...waited.job, timed_out: waited.timed_out });
          if (!waited.timed_out && waited.job?.status === "completed" && (args.save_to || client.outputDir)) {
            const dl = await client.downloadFromJob({
              kind: "voice",
              id: waited.job.id,
              fileUrl: waited.job.file,
              saveTo: args.save_to,
              extFallback: `.${args.audio_type}`,
            });
            out.saved_path = dl.saved_path;
            out.bytes = dl.bytes;
          }
          return jsonResult(out, waited.job?.status === "failed");
        } catch (pollErr) {
          if (pollErr instanceof RanxeApiError && pollErr.status === 404) {
            return jsonResult({
              ...created,
              polling_note: "Job submitted. Server does not expose GET /v1/tts/{id} yet; check your Ranxe Library or update the server.",
            });
          }
          throw pollErr;
        }
      } catch (err) {
        return errorResult(err, client);
      }
    }
  );

  // 13. Get voice job
  server.registerTool(
    "ranxe_get_voice",
    {
      title: "Get Voice Job Status",
      description: "Check status of a voice synthesis job, optionally wait until finished, and download MP3/WAV.",
      inputSchema: {
        id: z.string().min(1).describe("Voice job ID (e.g. tts_...)."),
        wait_for_completion: z.boolean().optional().default(false),
        timeout_seconds: z.number().int().min(10).max(300).optional().default(90),
        save_to: z.string().optional().describe("Optional local file path or directory to save audio."),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ id, wait_for_completion, timeout_seconds, save_to }) => {
      try {
        let job;
        let timedOut = false;
        if (wait_for_completion) {
          const waited = await client.waitForJob(() => client.getVoice(id), {
            intervalMs: 3000,
            timeoutMs: timeout_seconds * 1000,
          });
          job = waited.job;
          timedOut = waited.timed_out;
        } else {
          job = await client.getVoice(id);
        }

        const out = client.enrichJobMediaUrls({ ...job, timed_out: timedOut });
        if (job?.status === "completed" && (save_to || client.outputDir)) {
          const dl = await client.downloadFromJob({
            kind: "voice",
            id: job.id,
            fileUrl: job.file,
            saveTo: save_to,
            extFallback: `.${job.audio_type || "mp3"}`,
          });
          out.saved_path = dl.saved_path;
          out.bytes = dl.bytes;
        }
        return jsonResult(out, job?.status === "failed");
      } catch (err) {
        return errorResult(err, client);
      }
    }
  );

  // 14. List voice jobs
  server.registerTool(
    "ranxe_list_voice_jobs",
    {
      title: "List Voice Jobs",
      description: "List your recent AI voiceover jobs with status, duration, price, and audio file URLs.",
      inputSchema: {
        limit: z.number().int().min(1).max(100).optional().default(24),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ limit }) => {
      try {
        const res = await client.listVoicesJobs({ limit });
        if (Array.isArray(res?.items)) {
          res.items = res.items.map((it) => client.enrichJobMediaUrls(it));
        }
        return jsonResult(res);
      } catch (err) {
        return errorResult(err, client);
      }
    }
  );

  // 15. Download completed media asset
  server.registerTool(
    "ranxe_download_media",
    {
      title: "Download Completed Ranxe Media",
      description: "Download the output MP4, image, or MP3/WAV from any completed Ranxe job to a local file or folder.",
      inputSchema: {
        kind: z.enum(["video", "image", "voice"]).describe("Job category."),
        id: z.string().min(1).describe("Job ID."),
        save_to: z.string().describe("Target local file path or directory."),
        image_index: z.number().int().min(0).max(3).optional().default(0).describe("Image index (0-based) for multi-image jobs."),
      },
      annotations: { idempotentHint: true },
    },
    async ({ kind, id, save_to, image_index }) => {
      try {
        let job;
        let fileUrl = "";
        let extFallback = ".bin";
        if (kind === "video") {
          job = await client.getVideo(id);
          fileUrl = job.file;
          extFallback = ".mp4";
        } else if (kind === "image") {
          job = await client.getImage(id);
          fileUrl = (job.files || [])[image_index] || "";
          extFallback = ".webp";
        } else {
          job = await client.getVoice(id);
          fileUrl = job.file;
          extFallback = `.${job.audio_type || "mp3"}`;
        }

        if (job.status !== "completed") {
          return jsonResult(
            {
              error: "not_ready",
              status: job.status,
              message: `Job ${id} is currently "${job.status}", not completed.`,
            },
            true
          );
        }

        const dl = await client.downloadFromJob({
          kind,
          id,
          fileUrl,
          saveTo: save_to,
          index: image_index,
          extFallback,
        });

        return jsonResult({
          id,
          kind,
          status: job.status,
          ...dl,
        });
      } catch (err) {
        return errorResult(err, client);
      }
    }
  );

  // Optional MCP resource with concise usage workflow
  server.registerResource(
    "ranxe-workflow-guide",
    "ranxe://guide",
    {
      title: "Ranxe Studio MCP Workflow Guide",
      description: "Recommended workflow for safe, cost-controlled AI video, image, and voice generation.",
      mimeType: "text/markdown",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          text: [
            "# Ranxe Studio MCP Workflow",
            "",
            "1. Inspect wallet balance and concurrency slots with `ranxe_account_status`.",
            "2. Discover models, parameter limits, and voices with `ranxe_list_models`.",
            "3. Validate parameters and exact VND cost before submitting with `ranxe_quote_cost`.",
            "4. Generate media with `ranxe_create_video` / `ranxe_create_video_batch` / `ranxe_create_image` / `ranxe_create_voice`.",
            "5. Pass `client_ref` for idempotency and `save_to` to automatically download outputs locally.",
            "6. Cancel queued video jobs anytime via `ranxe_cancel_video` for an automatic wallet refund.",
          ].join("\n"),
        },
      ],
    })
  );

  return { server, client };
}
