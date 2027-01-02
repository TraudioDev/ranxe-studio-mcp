/**
 * Pre-flight validation & VND cost estimation for Video, Image, and Voice jobs.
 */

export function normalizeVideoModelList(modelsPayload) {
  const list = Array.isArray(modelsPayload?.models)
    ? modelsPayload.models
    : Array.isArray(modelsPayload?.video_models)
      ? modelsPayload.video_models
      : [];
  return list;
}

export function normalizeImageModelList(modelsPayload, pricesPayload) {
  const list = Array.isArray(modelsPayload?.image_models)
    ? modelsPayload.image_models
    : Array.isArray(pricesPayload?.image_prices)
      ? pricesPayload.image_prices
      : [];
  return list;
}

export function summarizeVideoModel(m) {
  const fastPrices = [];
  for (const resMap of Object.values(m.prices || {})) {
    for (const val of Object.values(resMap || {})) {
      if (typeof val === "number" && val > 0) fastPrices.push(val);
    }
  }
  const minPrice = fastPrices.length ? Math.min(...fastPrices) : null;
  const maxPrice = fastPrices.length ? Math.max(...fastPrices) : null;

  return {
    model: m.model,
    resolutions: m.resolutions || [],
    durations: m.durations || [],
    dur_min: m.dur_min ?? null,
    dur_max: m.dur_max ?? null,
    ratios: m.ratios || [],
    supports_hd: Array.isArray(m.hd_res) && m.hd_res.length > 0,
    hd_resolutions: m.hd_res || [],
    allow_frame_mode: Boolean(m.allow_frame_mode),
    max_images: m.max_images ?? 0,
    max_videos: m.max_videos ?? 0,
    min_audios: m.min_audios ?? 0,
    max_audios: m.max_audios ?? 0,
    max_files: m.max_files ?? 0,
    video_sec_max: m.video_sec_max ?? 0,
    audio_sec_max: m.audio_sec_max ?? 0,
    video_ref_resolutions: m.video_ref_res || [],
    video_ref_min_price_vnd: m.video_ref_min_price ?? null,
    combo_min_images: m.combo_min_images || undefined,
    min_price_vnd: minPrice,
    max_price_vnd: maxPrice,
  };
}

export function allowedRatiosForVideo(modelSpec, resolution, duration, defaultRatios = []) {
  const combo = modelSpec?.combo_ratios || {};
  const exactKey = `${resolution}:${duration}`;
  if (Array.isArray(combo[exactKey]) && combo[exactKey].length > 0) {
    return combo[exactKey];
  }
  const resKey = String(resolution);
  if (Array.isArray(combo[resKey]) && combo[resKey].length > 0) {
    return combo[resKey];
  }
  if (Array.isArray(modelSpec?.ratios) && modelSpec.ratios.length > 0) {
    return modelSpec.ratios;
  }
  return defaultRatios;
}

export function minImagesForVideo(modelSpec, resolution, duration) {
  const combo = modelSpec?.combo_min_images || {};
  const exactKey = `${resolution}:${duration}`;
  if (typeof combo[exactKey] === "number") return combo[exactKey];
  const resKey = String(resolution);
  if (typeof combo[resKey] === "number") return combo[resKey];
  return 0;
}

export function maxPromptCharsForVideo(modelName, imageMode = "reference") {
  const low = String(modelName || "").trim().toLowerCase();
  if (low.includes("happywan") || low.includes("happy-wan")) {
    const modeLow = String(imageMode || "reference").trim().toLowerCase();
    return modeLow === "first_frame" || modeLow === "last_frame" || modeLow === "first_last" ? 5000 : 15000;
  }
  if (low.includes("seedance 2.0 mini") || low.includes("seedance-2.0-mini") || low.includes("seedance2.0mini")) {
    return 5000;
  }
  if ((low.includes("seedance 2.5") || low.includes("seedance-2.5") || low.includes("seedance2.5")) && !low.includes("flash")) {
    return 15000;
  }
  if (low.includes("muse 2") || low.includes("muse-2") || low.includes("muse-video-2") || low.includes("muse2")) {
    return 10000;
  }
  if (low.includes("muse")) {
    return 4000;
  }
  if (low.includes("minimax h3 lipsync")) {
    return 8000;
  }
  return 20000;
}

export function quoteVideo({
  modelsPayload,
  model,
  prompt,
  duration = 5,
  resolution = 720,
  ratio = "9:16",
  speed = "fast",
  audio = true,
  imageMode = "reference",
  imageCount = 0,
  videoCount = 0,
  audioCount = 0,
  count = 1,
}) {
  const models = normalizeVideoModelList(modelsPayload);
  const defaultRatios = modelsPayload?.ratios || ["auto", "1:1", "4:3", "3:4", "16:9", "9:16", "21:9"];
  const targetName = model || models[0]?.model;
  const spec = models.find((m) => m.model === targetName);

  const errors = [];
  if (!spec) {
    return {
      supported: false,
      model: targetName || null,
      unit_price_vnd: 0,
      total_price_vnd: 0,
      validation_errors: [
        `Unknown video model "${targetName}". Available models: ${models.map((m) => m.model).join(", ")}`,
      ],
    };
  }

  let effectiveImageMode = imageMode || "reference";
  if (spec.model.toLowerCase() === "kling 4.5 preview") {
    if (videoCount > 0 || audioCount > 0) {
      errors.push(`"${spec.model}" only supports start/end frame images (no reference videos or audios).`);
    }
    if (imageCount > 2) {
      errors.push(`"${spec.model}" supports at most 2 images (start frame and end frame).`);
    }
    if (imageCount === 1) effectiveImageMode = "first_frame";
    if (imageCount === 2) effectiveImageMode = "first_last";
  }

  if (spec.allow_frame_mode === false && effectiveImageMode !== "reference") {
    errors.push(`Model "${spec.model}" only supports image_mode="reference".`);
  }

  if (typeof prompt === "string") {
    const promptLen = Array.from(prompt.trim()).length;
    const maxPrompt = maxPromptCharsForVideo(spec.model, effectiveImageMode);
    if (promptLen > maxPrompt) {
      errors.push(`Prompt length (${promptLen}) exceeds maximum ${maxPrompt} characters for "${spec.model}".`);
    }
  }

  const resolutions = spec.resolutions || [];
  if (!resolutions.includes(resolution)) {
    errors.push(`Resolution ${resolution}p is not supported for "${spec.model}". Allowed: ${resolutions.join(", ")}.`);
  }

  const durMin = spec.dur_min || Math.min(...(spec.durations || [duration]));
  const durMax = spec.dur_max || Math.max(...(spec.durations || [duration]));
  if (duration < durMin || duration > durMax) {
    errors.push(`Duration ${duration}s out of range for "${spec.model}" (${durMin}s–${durMax}s).`);
  }

  const allowedRatios = allowedRatiosForVideo(spec, resolution, duration, defaultRatios);
  if (allowedRatios.length > 0 && !allowedRatios.includes(ratio)) {
    errors.push(`Ratio "${ratio}" is not allowed for "${spec.model}" at ${resolution}p/${duration}s. Allowed: ${allowedRatios.join(", ")}.`);
  }

  const minImgs = minImagesForVideo(spec, resolution, duration);
  if (imageCount < minImgs) {
    errors.push(`"${spec.model}" at ${resolution}p requires at least ${minImgs} reference image(s).`);
  }
  const minAuds = Number(spec.min_audios || 0);
  if (minAuds > 0 && audioCount < minAuds) {
    errors.push(`"${spec.model}" requires at least ${minAuds} reference audio file(s).`);
  }
  if (effectiveImageMode === "first_frame" && imageCount !== 1) {
    errors.push(`image_mode="first_frame" requires exactly 1 image (got ${imageCount}).`);
  }
  if (effectiveImageMode === "first_last" && imageCount !== 2) {
    errors.push(`image_mode="first_last" requires exactly 2 images (got ${imageCount}).`);
  }

  if (typeof spec.max_images === "number" && imageCount > spec.max_images) {
    errors.push(`Too many images (${imageCount} > max ${spec.max_images}) for "${spec.model}".`);
  }
  if (typeof spec.max_videos === "number" && videoCount > spec.max_videos) {
    errors.push(`Too many videos (${videoCount} > max ${spec.max_videos}) for "${spec.model}".`);
  }
  if (typeof spec.max_audios === "number" && audioCount > spec.max_audios) {
    errors.push(`Too many audios (${audioCount} > max ${spec.max_audios}) for "${spec.model}".`);
  }
  if (typeof spec.max_files === "number" && spec.max_files > 0) {
    const totalFiles = imageCount + videoCount + audioCount;
    if (totalFiles > spec.max_files) {
      errors.push(`Total reference files (${totalFiles}) exceeds max_files (${spec.max_files}) for "${spec.model}".`);
    }
  }
  if (audioCount > 0 && imageCount === 0 && videoCount === 0) {
    errors.push("Reference audio requires at least 1 reference image or reference video.");
  }

  if (videoCount > 0 && Array.isArray(spec.video_ref_res) && spec.video_ref_res.length > 0) {
    if (!spec.video_ref_res.includes(resolution)) {
      errors.push(
        `Video reference on "${spec.model}" is only supported at resolution(s): ${spec.video_ref_res.join(", ")}p.`
      );
    }
  }

  const priceTable = speed === "hd" ? spec.hd_prices : spec.prices;
  if (speed === "hd" && (!spec.hd_res?.includes(resolution) || !priceTable)) {
    errors.push(`speed="hd" is not supported for "${spec.model}" at ${resolution}p.`);
  }

  const resMap = priceTable?.[String(resolution)] || {};
  let unitPrice = resMap[String(duration)];
  if (typeof unitPrice !== "number" || unitPrice <= 0) {
    errors.push(`No price configured for "${spec.model}" at ${resolution}p / ${duration}s / ${speed}.`);
    unitPrice = 0;
  }

  const resRefMin = Number(
    modelsPayload?.video_ref_mins_by_res?.[spec.model]?.[String(resolution)] ??
      spec.video_ref_mins_by_res?.[String(resolution)] ??
      spec.video_ref_min_price
  );
  if (videoCount > 0 && Number.isFinite(resRefMin) && resRefMin > unitPrice && unitPrice > 0) {
    unitPrice = resRefMin;
  }

  const qty = Math.max(1, Number(count) || 1);
  return {
    supported: errors.length === 0 && unitPrice > 0,
    model: spec.model,
    resolution,
    duration,
    ratio,
    speed,
    audio,
    image_mode: effectiveImageMode,
    unit_price_vnd: unitPrice,
    count: qty,
    total_price_vnd: unitPrice * qty,
    expected_unit_price: errors.length === 0 && unitPrice > 0 ? unitPrice : null,
    validation_errors: errors,
  };
}

export function quoteImage({ modelsPayload, pricesPayload, model, n = 1, ratio = "1:1", imageCount = 0 }) {
  const models = normalizeImageModelList(modelsPayload, pricesPayload);
  const targetName = model || models[0]?.model;
  const spec = models.find((m) => m.model === targetName);
  const errors = [];

  if (!spec) {
    return {
      supported: false,
      model: targetName || null,
      unit_price_vnd: 0,
      total_price_vnd: 0,
      validation_errors: [
        `Unknown image model "${targetName}". Available models: ${models.map((m) => m.model).join(", ")}`,
      ],
    };
  }

  const maxImages = Number(modelsPayload?.image_max_images || pricesPayload?.image_max_images || 10);
  const qty = Math.max(1, Math.min(4, Number(n) || 1));
  if (n < 1 || n > 4) {
    errors.push("Parameter n must be between 1 and 4.");
  }
  if (imageCount > maxImages) {
    errors.push(`Maximum ${maxImages} reference images allowed per image job.`);
  }
  const unitPrice = Number(spec.price) || 0;
  return {
    supported: errors.length === 0 && unitPrice > 0,
    model: spec.model,
    ratio,
    n: qty,
    unit_price_vnd: unitPrice,
    total_price_vnd: unitPrice * qty,
    validation_errors: errors,
  };
}

export function quoteVoice({ pricesPayload, modelsPayload, text = "", charCount, speakerId }) {
  const ttsCfg = pricesPayload?.tts_prices || {};
  const perChars = Number(ttsCfg.per_chars) || 100;
  const pricePerBlock = Number(ttsCfg.price_per_block) || 400;
  const minPerJob = Number(ttsCfg.min_per_job) || 200;
  const maxChars = Number(ttsCfg.max_chars) || 50000;
  const discountPct = Number(ttsCfg.discount_pct) || 0;

  const chars = typeof charCount === "number" ? charCount : Array.from(String(text || "")).length;
  const errors = [];

  if (chars <= 0) {
    errors.push("Text must not be empty.");
  }
  if (chars > maxChars) {
    errors.push(`Text exceeds maximum length (${chars} > ${maxChars} chars).`);
  }
  if (speakerId) {
    const voices = modelsPayload?.tts_voices || ttsCfg.voices || [];
    if (voices.length > 0 && !voices.some((v) => v.id === speakerId || v.voice_id === speakerId)) {
      errors.push(`Unknown speaker_id "${speakerId}". Call ranxe_list_models(kind="voice") to browse available voices.`);
    }
  }

  const blocks = Math.max(1, Math.ceil(chars / perChars));
  let price = Math.max(minPerJob, blocks * pricePerBlock);
  if (discountPct > 0) {
    price = Math.max(10, Math.round((price * (100 - discountPct)) / 100 / 10) * 10);
  }
  if (chars <= 0) price = 0;

  return {
    supported: errors.length === 0 && price > 0,
    chars,
    per_chars: perChars,
    price_per_block_vnd: pricePerBlock,
    min_per_job_vnd: minPerJob,
    total_price_vnd: price,
    validation_errors: errors,
  };
}
