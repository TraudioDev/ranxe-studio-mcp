import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeErrorMessage, sanitizeVoiceItem, stripSensitiveFields } from "../src/sanitize.js";

test("stripSensitiveFields removes provider and upstream model metadata recursively", () => {
  const input = {
    id: "ord_123",
    model: "Studio Video Pro",
    provider: "internal-upstream-a",
    tts_provider: "internal-voice-engine",
    upstream_provider: "vendor-x",
    upstream_model: "raw-model-720p-v2",
    upstream_task_id: "task_999",
    upstream_cost_vnd: 5000,
    upstream_cost_cny: 1.5,
    used_fallback: true,
    price_formula: "¥0.27/s * 5s = 5346đ",
    selected_group_id: "grp_1",
    selected_group_name: "Alpha Route",
    selected_provider: "internal-vendor-b",
    selected_model: "raw-vendor-model",
    off_peak_discount_pct: 12,
    off_peak_max_attempts: 7,
    normal_unit_price: 9000,
    inherit_agency: true,
    excluded_models: ["vendor-x|raw-m"],
    min_margin_pct: 18,
    fallback_max_loss_pct: 10,
    loss_guard_enabled: true,
    agency_id: "ag_internal_1",
    agency_member_id: "agm_1",
    nested: [
      {
        id: "v_1",
        name: "Voice One",
        modelId: "org/raw-tts-model",
        refName: "sample.wav",
        edgeVoiceName: "xx-YY-RawNeural",
        provider: "internal-voice-vendor",
      },
    ],
  };

  const out = stripSensitiveFields(input);
  const serialized = JSON.stringify(out);
  assert.equal(out.id, "ord_123");
  assert.equal(out.model, "Studio Video Pro");
  assert.equal(out.nested[0].name, "Voice One");

  for (const forbidden of [
    "provider",
    "tts_provider",
    "upstream_provider",
    "upstream_model",
    "upstream_task_id",
    "upstream_cost",
    "used_fallback",
    "modelId",
    "refName",
    "edgeVoiceName",
    "raw-model-720p-v2",
    "org/raw-tts-model",
    "internal-upstream-a",
    "price_formula",
    "selected_group_id",
    "selected_group_name",
    "selected_provider",
    "selected_model",
    "Alpha Route",
    "internal-vendor-b",
    "off_peak_discount_pct",
    "off_peak_max_attempts",
    "normal_unit_price",
    "inherit_agency",
    "excluded_models",
    "min_margin_pct",
    "fallback_max_loss_pct",
    "loss_guard_enabled",
    "agency_id",
    "agency_member_id",
  ]) {
    assert.equal(serialized.includes(forbidden), false, `should strip ${forbidden}`);
  }
});

test("sanitizeVoiceItem maps clean fields and drops internal engine metadata", () => {
  const cleaned = sanitizeVoiceItem({
    id: "voice_north_01",
    name: "Minh Anh",
    language: "vi",
    locale: "vi-VN",
    supported_languages: ["vi", "en"],
    gender: "Female",
    region: "North",
    category: "Narration",
    description: "Warm narration voice",
    modelId: "vendor/secret-model",
    refName: "secret_ref.wav",
    edgeVoiceName: "secret-neural",
    provider: "secret-provider",
    isPopular: true,
    defaultSpeed: 1.0,
  });

  assert.equal(cleaned.voice_id, "voice_north_01");
  assert.equal(cleaned.name, "Minh Anh");
  assert.equal(cleaned.is_popular, true);
  assert.equal("provider" in cleaned, false);
  assert.equal("modelId" in cleaned, false);
  assert.equal("refName" in cleaned, false);
  assert.equal("edgeVoiceName" in cleaned, false);
});

test("sanitizeErrorMessage redacts API keys, upstream IDs, provider fields, and non-Ranxe URLs", () => {
  const secret = "sk-supersecretkey123456";
  const raw = `Upstream HTTP 503 (req=req_abc99 provider=internal-vendor-b) from https://internal-vendor.example.com/v1/gen with Bearer ${secret}`;
  const clean = sanitizeErrorMessage(raw, secret);

  assert.equal(clean.includes(secret), false);
  assert.equal(clean.includes("internal-vendor.example.com"), false);
  assert.equal(clean.includes("req_abc99"), false);
  assert.equal(clean.includes("internal-vendor-b"), false);
  assert.equal(clean.toLowerCase().includes("upstream"), false);
  assert.equal(clean.includes("app.ranxe.com"), false);

  const ranxeMsg = sanitizeErrorMessage("Check https://app.ranxe.com/api for details", secret);
  assert.equal(ranxeMsg.includes("https://app.ranxe.com/api"), true);
});
