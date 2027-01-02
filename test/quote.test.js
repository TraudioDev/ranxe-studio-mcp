import test from "node:test";
import assert from "node:assert/strict";
import { quoteImage, quoteVideo, quoteVoice } from "../src/quote.js";

const mockModelsPayload = {
  ratios: ["auto", "1:1", "16:9", "9:16"],
  models: [
    {
      model: "Studio Video A",
      resolutions: [480, 720],
      durations: [5, 10],
      dur_min: 4,
      dur_max: 15,
      max_images: 9,
      max_videos: 2,
      max_audios: 2,
      max_files: 10,
      allow_frame_mode: true,
      video_ref_res: [720],
      video_ref_min_price: 9000,
      hd_res: [720],
      combo_ratios: { "480:5": ["1:1", "16:9"] },
      prices: {
        "480": { "5": 3000, "10": 6000 },
        "720": { "5": 5000, "10": 10000 },
      },
      hd_prices: {
        "720": { "5": 8000, "10": 15000 },
      },
    },
    {
      model: "Kling 4.5",
      resolutions: [480, 1080],
      durations: [4, 5, 10],
      dur_min: 3,
      dur_max: 45,
      max_images: 9,
      max_videos: 0,
      max_audios: 0,
      max_files: 9,
      allow_frame_mode: true,
      prices: { "480": { "5": 6500 }, "1080": { "5": 13400 } },
    },
    {
      model: "Kling 4.5 Preview",
      resolutions: [480, 1080],
      durations: [4, 5, 10],
      dur_min: 3,
      dur_max: 45,
      max_images: 2,
      max_videos: 0,
      max_audios: 0,
      max_files: 2,
      allow_frame_mode: true,
      prices: { "480": { "5": 7500 }, "1080": { "5": 15000 } },
    },
    {
      model: "MiniMax H3",
      resolutions: [480, 720, 1080, 2048],
      durations: [5, 10, 15],
      dur_min: 5,
      dur_max: 15,
      max_images: 9,
      prices: { "480": { "5": 2500 }, "720": { "5": 4500 }, "1080": { "5": 6000 }, "2048": { "5": 8200 } },
    },
    {
      model: "Seedance 2.6",
      resolutions: [720, 1080, 2160],
      durations: [4, 5, 10],
      dur_min: 4,
      dur_max: 30,
      max_images: 30,
      max_videos: 10,
      max_audios: 10,
      allow_frame_mode: true,
      prices: { "720": { "5": 9000 }, "1080": { "5": 19600 }, "2160": { "5": 34000 } },
    },
  ],
  image_models: [
    { model: "Studio Image A", price: 500 },
  ],
  tts_voices: [
    { id: "voice_01", name: "Voice 01", language: "vi" },
  ],
};

test("quoteVideo validates limits and computes exact VND price", () => {
  const ok = quoteVideo({
    modelsPayload: mockModelsPayload,
    model: "Studio Video A",
    duration: 5,
    resolution: 720,
    ratio: "9:16",
    speed: "fast",
    count: 3,
  });
  assert.equal(ok.supported, true);
  assert.equal(ok.unit_price_vnd, 5000);
  assert.equal(ok.total_price_vnd, 15000);
  assert.equal(ok.expected_unit_price, 5000);

  // Video reference enforces video_ref_res + video_ref_min_price
  const badResRef = quoteVideo({
    modelsPayload: mockModelsPayload,
    model: "Studio Video A",
    duration: 5,
    resolution: 480,
    ratio: "16:9",
    videoCount: 1,
  });
  assert.equal(badResRef.supported, false);

  const okRef = quoteVideo({
    modelsPayload: mockModelsPayload,
    model: "Studio Video A",
    duration: 5,
    resolution: 720,
    ratio: "9:16",
    videoCount: 1,
  });
  assert.equal(okRef.supported, true);
  assert.equal(okRef.unit_price_vnd, 9000);

  // Per-resolution video_ref_mins_by_res overrides video_ref_min_price
  const okRefByRes = quoteVideo({
    modelsPayload: {
      ...mockModelsPayload,
      video_ref_mins_by_res: { "Studio Video A": { "720": 7200 } },
    },
    model: "Studio Video A",
    duration: 5,
    resolution: 720,
    ratio: "9:16",
    videoCount: 1,
  });
  assert.equal(okRefByRes.supported, true);
  assert.equal(okRefByRes.unit_price_vnd, 7200);

  // Combo ratio validation
  const badComboRatio = quoteVideo({
    modelsPayload: mockModelsPayload,
    model: "Studio Video A",
    duration: 5,
    resolution: 480,
    ratio: "9:16",
  });
  assert.equal(badComboRatio.supported, false);

  // 2K (2048p) and 4K (2160p) support
  const ok2k = quoteVideo({
    modelsPayload: mockModelsPayload,
    model: "MiniMax H3",
    duration: 5,
    resolution: 2048,
    ratio: "16:9",
  });
  assert.equal(ok2k.supported, true);
  assert.equal(ok2k.unit_price_vnd, 8200);

  // 4K (2160p) support
  const ok4k = quoteVideo({
    modelsPayload: mockModelsPayload,
    model: "Seedance 2.6",
    duration: 5,
    resolution: 2160,
    ratio: "16:9",
  });
  assert.equal(ok4k.supported, true);
  assert.equal(ok4k.unit_price_vnd, 34000);

  // Kling 4.5 supports standard multi-image reference up to 9 images without forcing first_last
  const k45TwoRef = quoteVideo({
    modelsPayload: mockModelsPayload,
    model: "Kling 4.5",
    duration: 5,
    resolution: 480,
    ratio: "9:16",
    imageCount: 2,
  });
  assert.equal(k45TwoRef.supported, true);
  assert.equal(k45TwoRef.image_mode, "reference");

  const k45NineRef = quoteVideo({
    modelsPayload: mockModelsPayload,
    model: "Kling 4.5",
    duration: 5,
    resolution: 480,
    ratio: "9:16",
    imageCount: 9,
  });
  assert.equal(k45NineRef.supported, true);
  assert.equal(k45NineRef.image_mode, "reference");

  // Kling 4.5 Preview enforces frame-only rules (max 2 frames)
  const k45PrevTwo = quoteVideo({
    modelsPayload: mockModelsPayload,
    model: "Kling 4.5 Preview",
    duration: 5,
    resolution: 480,
    ratio: "9:16",
    imageCount: 2,
  });
  assert.equal(k45PrevTwo.supported, true);
  assert.equal(k45PrevTwo.image_mode, "first_last");

  const k45PrevThree = quoteVideo({
    modelsPayload: mockModelsPayload,
    model: "Kling 4.5 Preview",
    duration: 5,
    resolution: 480,
    ratio: "9:16",
    imageCount: 3,
  });
  assert.equal(k45PrevThree.supported, false);

  // First-last requires 2 images
  const badFrames = quoteVideo({
    modelsPayload: mockModelsPayload,
    model: "Studio Video A",
    duration: 5,
    resolution: 720,
    ratio: "9:16",
    imageMode: "first_last",
    imageCount: 1,
  });
  assert.equal(badFrames.supported, false);
});

test("quoteImage and quoteVoice compute accurate pricing and catch errors", () => {
  const imgOk = quoteImage({
    modelsPayload: mockModelsPayload,
    model: "Studio Image A",
    n: 4,
    ratio: "1:1",
  });
  assert.equal(imgOk.supported, true);
  assert.equal(imgOk.total_price_vnd, 2000);

  const voiceOk = quoteVoice({
    modelsPayload: mockModelsPayload,
    pricesPayload: {
      tts_prices: { per_chars: 100, price_per_block: 400, min_per_job: 200, max_chars: 50000, discount_pct: 10 },
    },
    text: "a".repeat(250),
    speakerId: "voice_01",
  });
  assert.equal(voiceOk.supported, true);
  assert.equal(voiceOk.chars, 250);
  // 3 blocks * 400 = 1200 -> 10% off = 1080 (rounded to nearest 10)
  assert.equal(voiceOk.total_price_vnd, 1080);

  const badVoice = quoteVoice({
    modelsPayload: mockModelsPayload,
    pricesPayload: {},
    text: "hello",
    speakerId: "nonexistent_voice",
  });
  assert.equal(badVoice.supported, false);

  const musePayload = {
    ratios: ["16:9", "9:16"],
    models: [
      { model: "Muse 1", resolutions: [720], durations: [60], dur_min: 10, dur_max: 60, allow_frame_mode: false, prices: { "720": { "60": 13400 } } },
      { model: "Muse 2", resolutions: [720], durations: [30], dur_min: 5, dur_max: 60, allow_frame_mode: true, prices: { "720": { "30": 8500 } } },
    ],
  };
  const muse1Over = quoteVideo({ modelsPayload: musePayload, model: "Muse 1", resolution: 720, duration: 60, ratio: "9:16", prompt: "a".repeat(4001) });
  assert.equal(muse1Over.supported, false);
  assert.match(muse1Over.validation_errors[0], /4000/);

  const muse2Over = quoteVideo({ modelsPayload: musePayload, model: "Muse 2", resolution: 720, duration: 30, ratio: "9:16", prompt: "a".repeat(10001) });
  assert.equal(muse2Over.supported, false);
  assert.match(muse2Over.validation_errors[0], /10000/);

  const seedancePayload = {
    ratios: ["16:9", "9:16"],
    models: [
      { model: "Seedance 2.0 Mini", resolutions: [720], durations: [5], allow_frame_mode: false, prices: { "720": { "5": 2000 } } },
      { model: "Seedance 2.5", resolutions: [720], durations: [5], allow_frame_mode: false, prices: { "720": { "5": 3000 } } },
      { model: "Seedance 2.5 Flash", resolutions: [720], durations: [5], allow_frame_mode: false, prices: { "720": { "5": 2500 } } },
      { model: "Seedance 2.0 Fast", resolutions: [720], durations: [5], allow_frame_mode: false, prices: { "720": { "5": 2500 } } },
    ],
  };
  const miniOver = quoteVideo({ modelsPayload: seedancePayload, model: "Seedance 2.0 Mini", resolution: 720, duration: 5, ratio: "9:16", prompt: "a".repeat(5001) });
  assert.equal(miniOver.supported, false);
  assert.match(miniOver.validation_errors[0], /5000/);

  const s25Over = quoteVideo({ modelsPayload: seedancePayload, model: "Seedance 2.5", resolution: 720, duration: 5, ratio: "9:16", prompt: "a".repeat(15001) });
  assert.equal(s25Over.supported, false);
  assert.match(s25Over.validation_errors[0], /15000/);

  const s25FlashOk = quoteVideo({ modelsPayload: seedancePayload, model: "Seedance 2.5 Flash", resolution: 720, duration: 5, ratio: "9:16", prompt: "a".repeat(16000) });
  assert.equal(s25FlashOk.supported, true);

  const s20FastOk = quoteVideo({ modelsPayload: seedancePayload, model: "Seedance 2.0 Fast", resolution: 720, duration: 5, ratio: "9:16", prompt: "a".repeat(12938) });
  assert.equal(s20FastOk.supported, true);

  const lipPayload = {
    ratios: ["auto", "16:9", "9:16"],
    models: [
      {
        model: "MiniMax H3 LipSync",
        resolutions: [720, 1080],
        durations: [5, 10, 15, 30, 45, 60],
        dur_min: 2,
        dur_max: 60,
        max_images: 1,
        max_videos: 0,
        min_audios: 1,
        max_audios: 1,
        audio_sec_max: 60,
        allow_frame_mode: false,
        combo_min_images: { "720": 1, "1080": 1 },
        prices: { "720": { "60": 1300 }, "1080": { "30": 1300 } },
      },
    ],
  };
  const lipMissingAud = quoteVideo({ modelsPayload: lipPayload, model: "MiniMax H3 LipSync", resolution: 720, duration: 60, ratio: "9:16", imageCount: 1, audioCount: 0 });
  assert.equal(lipMissingAud.supported, false);
  const lipOk720 = quoteVideo({ modelsPayload: lipPayload, model: "MiniMax H3 LipSync", resolution: 720, duration: 60, ratio: "9:16", imageCount: 1, audioCount: 1 });
  assert.equal(lipOk720.supported, true);
  assert.equal(lipOk720.unit_price_vnd, 1300);
  const lipBad1080 = quoteVideo({ modelsPayload: lipPayload, model: "MiniMax H3 LipSync", resolution: 1080, duration: 60, ratio: "9:16", imageCount: 1, audioCount: 1 });
  assert.equal(lipBad1080.supported, false);
});
