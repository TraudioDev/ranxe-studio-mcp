import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { RanxeClient } from "../src/client.js";
import { createRanxeMcpServer } from "../src/server.js";

function createMockFetch() {
  const state = {
    balance: 100000,
    videoJobs: {},
    imageJobs: {},
    voiceJobs: {},
  };

  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const p = u.pathname;
    const method = init.method || "GET";
    const body = init.body ? JSON.parse(init.body) : null;

    if (p === "/healthz") {
      return Response.json({ ok: true });
    }
    if (p === "/v1/models") {
      return Response.json({
        ratios: ["auto", "1:1", "9:16", "16:9"],
        models: [
          {
            model: "Studio Video A",
            resolutions: [480, 720],
            durations: [5, 10],
            dur_min: 5,
            dur_max: 15,
            max_images: 5,
            max_videos: 1,
            max_audios: 1,
            allow_frame_mode: true,
            prices: { "480": { "5": 3000 }, "720": { "5": 5000, "10": 10000 } },
          },
        ],
        image_models: [{ model: "Studio Image A", price: 800 }],
        tts_provider: "hidden-tts-vendor",
        tts_voices: [
          {
            id: "voice_vi_1",
            name: "Linh Chi",
            language: "vi",
            locale: "vi-VN",
            supported_languages: ["vi"],
            gender: "Female",
            region: "South",
            provider: "hidden-tts-vendor",
            modelId: "secret/tts-base-v1",
            refName: "internal_ref.wav",
            edgeVoiceName: "secret-edge",
            isPopular: true,
          },
        ],
        usd_vnd_rate: 25800,
      });
    }
    if (p === "/v1/me") {
      return Response.json({
        user_id: "u_demo",
        account_type: "agency",
        balance: state.balance,
        min_balance: 20000,
        can_create: true,
        active_orders: 1,
        max_concurrent_orders: 20,
        max_items_per_call: 100,
        sandbox: false,
        off_peak_available: true,
        off_peak_models: [{ model: "Studio Video A", resolutions: [720] }],
      });
    }
    if (p === "/v1/prices") {
      return Response.json({
        account_type: "agency",
        discount_pct: 10,
        model_discounts: {
          "Studio Video A": { default_pct: 20, by_res: { "480": 20, "720": 20 } },
        },
        video_models: [
          {
            model: "Studio Video A",
            resolutions: [480, 720],
            durations: [5, 10],
            dur_min: 5,
            dur_max: 15,
            max_images: 5,
            max_videos: 1,
            max_audios: 1,
            allow_frame_mode: true,
            prices: { "480": { "5": 2400 }, "720": { "5": 4000, "10": 8000 } },
          },
        ],
        video_ref_mins_by_res: {
          "Studio Video A": { "720": 4200 },
        },
        image_prices: [{ model: "Studio Image A", price: 800 }],
        tts_prices: { per_chars: 100, price_per_block: 400, min_per_job: 200, discount_pct: 10, max_chars: 50000 },
      });
    }
    if (p === "/v1/videos" && method === "POST") {
      const id = "ord_test_1";
      state.balance -= 5000;
      state.videoJobs[id] = {
        id,
        status: "completed",
        model: body.model,
        price: 5000,
        off_peak: Boolean(body.off_peak),
        file: "/media/ord_test_1.mp4",
        upstream_provider: "secret-vendor",
        upstream_model: "secret-raw-model",
      };
      return Response.json({
        id,
        status: "queued",
        model: body.model,
        price: 5000,
        off_peak: Boolean(body.off_peak),
        balance: state.balance,
      });
    }
    if (p === "/v1/videos/ord_test_1" && method === "GET") {
      return Response.json(state.videoJobs.ord_test_1);
    }
    if (p === "/v1/videos/ord_test_1/file" && method === "GET") {
      return new Response(Buffer.from("FAKE_MP4_BYTES"), { status: 200 });
    }
    if (p === "/v1/videos/ord_queued/file") {
      return Response.json({ error: "not_ready" }, { status: 409 });
    }
    if (p === "/v1/videos/ord_queued" && method === "DELETE") {
      state.balance += 5000;
      return Response.json({ ok: true, balance: state.balance });
    }
    if (p === "/v1/images" && method === "POST") {
      const id = "img_test_1";
      state.imageJobs[id] = {
        id,
        status: "completed",
        model: body.model,
        n: body.n || 1,
        files: ["/media/img_test_1_0.webp"],
      };
      return Response.json({ id, status: "queued", price: 800, balance: state.balance - 800 });
    }
    if (p === "/v1/images/img_test_1" && method === "GET") {
      return Response.json(state.imageJobs.img_test_1);
    }
    if (p === "/v1/images/img_test_1/file" && method === "GET") {
      return new Response(Buffer.from("FAKE_WEBP"), { status: 200 });
    }
    if (p === "/v1/tts" && method === "POST") {
      const id = "tts_test_1";
      state.voiceJobs[id] = {
        id,
        status: "completed",
        speaker_id: body.speaker_id,
        audio_type: body.audio_type || "mp3",
        file: "/media/tts_test_1.mp3",
        provider: "hidden-tts-vendor",
        model_id: "secret/tts-base-v1",
      };
      return Response.json({
        id,
        status: "processing",
        price: 400,
        balance: state.balance - 400,
        provider: "hidden-tts-vendor",
      });
    }
    if (p === "/v1/tts/tts_test_1" && method === "GET") {
      return Response.json(state.voiceJobs.tts_test_1);
    }
    if (p === "/v1/tts/tts_test_1/file" && method === "GET") {
      return new Response(Buffer.from("FAKE_MP3"), { status: 200 });
    }
    if (p === "/v1/videos/batch" && method === "POST") {
      return Response.json({
        items: body.items.map((it, idx) => {
          const id = `ord_b_${idx}`;
          state.videoJobs[id] = {
            id,
            status: "completed",
            model: it.model,
            price: 5000,
            file: `/media/${id}.mp4`,
          };
          return {
            index: idx,
            id,
            status: "queued",
            price: 5000,
            client_ref: it.client_ref,
          };
        }),
        balance: state.balance - 5000 * body.items.length,
      });
    }
    if (p.startsWith("/v1/videos/ord_b_") && p.endsWith("/file") && method === "GET") {
      return new Response(Buffer.from("FAKE_BATCH_MP4"), { status: 200 });
    }
    if (p.startsWith("/v1/videos/ord_b_") && method === "GET") {
      const id = p.split("/").pop();
      return Response.json(state.videoJobs[id]);
    }
    if (p === "/v1/videos/quote" && method === "POST") {
      if (body?.off_peak) {
        return Response.json({
          supported: true,
          off_peak: true,
          unit_price: 4000,
          base_price: 5000,
          discount_pct: 10,
          pricing_version: 99,
          supports_first_frame: true,
          price_formula: "should_be_stripped",
          selected_group_name: "should_be_stripped_group",
          off_peak_discount_pct: 20,
          off_peak_max_attempts: 9,
          normal_unit_price: 4500,
        });
      }
      return Response.json({
        supported: true,
        unit_price: 4500,
        base_price: 5000,
        discount_pct: 10,
        pricing_version: 99,
        supports_first_frame: true,
        price_formula: "should_be_stripped",
        selected_group_name: "should_be_stripped_group",
      });
    }

    return Response.json({ error: "not_found" }, { status: 404 });
  };

  return fetchImpl;
}

test("MCP server exposes all tools, enforces confidentiality, quotes, generates, and downloads", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "ranxe-mcp-e2e-"));
  const ranxeClient = new RanxeClient({
    baseUrl: "https://app.ranxe.com",
    apiKey: "sk-testkey123456",
    fetchImpl: createMockFetch(),
  });
  const { server } = createRanxeMcpServer({ client: ranxeClient });
  const mcpClient = new Client({ name: "test-client", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);

  try {
    const toolsList = await mcpClient.listTools();
    const toolNames = toolsList.tools.map((t) => t.name);
    for (const expected of [
      "ranxe_account_status",
      "ranxe_list_models",
      "ranxe_quote_cost",
      "ranxe_create_video",
      "ranxe_create_video_batch",
      "ranxe_get_video",
      "ranxe_list_videos",
      "ranxe_cancel_video",
      "ranxe_create_image",
      "ranxe_get_image",
      "ranxe_list_images",
      "ranxe_create_voice",
      "ranxe_get_voice",
      "ranxe_list_voice_jobs",
      "ranxe_download_media",
    ]) {
      assert.equal(toolNames.includes(expected), true, `missing tool ${expected}`);
    }

    // 1. Account status
    const acctRes = await mcpClient.callTool({
      name: "ranxe_account_status",
      arguments: { include_health: true },
    });
    const acct = JSON.parse(acctRes.content[0].text);
    assert.equal(acct.account_type, "agency");
    assert.equal(acct.balance_vnd, 100000);
    assert.equal(acct.available_slots, 19);
    assert.equal(acct.off_peak_available, true);
    assert.deepEqual(acct.off_peak_models, [{ model: "Studio Video A", resolutions: [720] }]);
    assert.equal(acct.health.ok, true);

    // 2. List models must never expose provider/modelId/edgeVoiceName/refName
    const modelsRes = await mcpClient.callTool({
      name: "ranxe_list_models",
      arguments: { kind: "all" },
    });
    const modelsRaw = modelsRes.content[0].text;
    const modelsParsed = JSON.parse(modelsRaw);
    assert.equal(modelsParsed.account_type, "agency");
    assert.equal(modelsParsed.discount_pct, 10);
    assert.equal(modelsParsed.video_models[0].min_price_vnd, 2400);
    assert.equal(modelsParsed.video_models[0].max_price_vnd, 8000);
    for (const leak of ["hidden-tts-vendor", "secret/tts-base-v1", "internal_ref.wav", "secret-edge", "tts_provider"]) {
      assert.equal(modelsRaw.includes(leak), false, `leaked ${leak}`);
    }

    // 2.5 Quote image preserves explicit 9:16 ratio instead of rewriting to 1:1
    const imgQuoteRes = await mcpClient.callTool({
      name: "ranxe_quote_cost",
      arguments: {
        kind: "image",
        model: "Studio Image A",
        ratio: "9:16",
        n: 2,
      },
    });
    const imgQuote = JSON.parse(imgQuoteRes.content[0].text);
    assert.equal(imgQuote.ratio, "9:16");
    assert.equal(imgQuote.total_price_vnd, 1600);

    // 2.6 Video quote uses live /v1/videos/quote when available & strips internal fields
    const vidQuoteRes = await mcpClient.callTool({
      name: "ranxe_quote_cost",
      arguments: {
        kind: "video",
        model: "Studio Video A",
        duration: 5,
        resolution: 720,
        ratio: "9:16",
        count: 2,
      },
    });
    const vidQuoteRaw = vidQuoteRes.content[0].text;
    const vidQuote = JSON.parse(vidQuoteRaw);
    assert.equal(vidQuote.supported, true);
    assert.equal(vidQuote.unit_price_vnd, 4500);
    assert.equal(vidQuote.total_price_vnd, 9000);
    assert.equal(vidQuote.discount_pct, 10);
    assert.equal(vidQuote.supports_first_frame, true);
    assert.equal(vidQuoteRaw.includes("should_be_stripped"), false);

    // 2.6b Off-peak quote supports off_peak flag while stripping internal pricing metadata
    const opQuoteRes = await mcpClient.callTool({
      name: "ranxe_quote_cost",
      arguments: {
        kind: "video",
        model: "Studio Video A",
        duration: 5,
        resolution: 720,
        ratio: "9:16",
        off_peak: true,
      },
    });
    const opQuoteRaw = opQuoteRes.content[0].text;
    const opQuote = JSON.parse(opQuoteRaw);
    assert.equal(opQuote.supported, true);
    assert.equal(opQuote.off_peak, true);
    assert.equal(opQuote.unit_price_vnd, 4000);
    for (const secretKey of ["off_peak_discount_pct", "off_peak_max_attempts", "normal_unit_price", "price_formula"]) {
      assert.equal(opQuoteRaw.includes(secretKey), false, `should strip ${secretKey}`);
    }

    // 2.7 Batch video wait_for_completion + save_to downloads all MP4s
    const batchWaitRes = await mcpClient.callTool({
      name: "ranxe_create_video_batch",
      arguments: {
        items: [{ prompt: "clip a" }, { prompt: "clip b" }],
        default_model: "Studio Video A",
        wait_for_completion: true,
        save_to: tmpDir,
      },
    });
    const batchWait = JSON.parse(batchWaitRes.content[0].text);
    assert.equal(batchWait.submitted_count, 2);
    assert.equal(batchWait.items[0].status, "completed");
    assert.equal(batchWait.items[0].file_url, "https://app.ranxe.com/media/ord_b_0.mp4");
    assert.equal(await fs.readFile(batchWait.items[1].saved_path, "utf8"), "FAKE_BATCH_MP4");

    // 3. Batch budget cap protects wallet
    const cappedRes = await mcpClient.callTool({
      name: "ranxe_create_video_batch",
      arguments: {
        items: [{ prompt: "one" }, { prompt: "two" }],
        max_total_cost_vnd: 6000,
      },
    });
    assert.equal(cappedRes.isError, true);
    const cappedBody = JSON.parse(cappedRes.content[0].text);
    assert.equal(cappedBody.error, "budget_cap_exceeded");
    assert.equal(cappedBody.estimated_total_vnd, 8000);

    // 4. Create video + wait + download to tmpDir
    const vidRes = await mcpClient.callTool({
      name: "ranxe_create_video",
      arguments: {
        prompt: "A golden sunrise over clouds",
        model: "Studio Video A",
        duration: 5,
        resolution: 720,
        ratio: "9:16",
        wait_for_completion: true,
        save_to: tmpDir,
      },
    });
    const vid = JSON.parse(vidRes.content[0].text);
    assert.equal(vid.status, "completed");
    assert.equal(vid.file_url, "https://app.ranxe.com/media/ord_test_1.mp4");
    assert.equal(vidRes.content[0].text.includes("secret-vendor"), false);
    assert.equal(vidRes.content[0].text.includes("secret-raw-model"), false);
    assert.equal(vid.bytes, 14);
    const savedVideo = await fs.readFile(vid.saved_path, "utf8");
    assert.equal(savedVideo, "FAKE_MP4_BYTES");

    // 5. Create image + download
    const imgRes = await mcpClient.callTool({
      name: "ranxe_create_image",
      arguments: {
        prompt: "Minimalist ceramic cup",
        model: "Studio Image A",
        wait_for_completion: true,
        save_to: tmpDir,
      },
    });
    const img = JSON.parse(imgRes.content[0].text);
    assert.equal(img.status, "completed");
    assert.equal(img.saved_files.length, 1);

    // 6. Create voice + download + verify no provider/model_id leak
    const voiceRes = await mcpClient.callTool({
      name: "ranxe_create_voice",
      arguments: {
        text: "Xin chao cac ban",
        speaker_id: "voice_vi_1",
        wait_for_completion: true,
        save_to: tmpDir,
      },
    });
    const voiceRaw = voiceRes.content[0].text;
    const voice = JSON.parse(voiceRaw);
    assert.equal(voice.status, "completed");
    assert.equal(voiceRaw.includes("hidden-tts-vendor"), false);
    assert.equal(voiceRaw.includes("secret/tts-base-v1"), false);
    assert.equal(voice.bytes, 8);
  } finally {
    await mcpClient.close().catch(() => {});
    await server.close().catch(() => {});
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
