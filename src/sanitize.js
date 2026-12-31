/**
 * Confidentiality & output sanitization layer.
 * Ensures internal routing metadata, backend model identifiers,
 * and API credentials never leak through MCP outputs.
 */

const STRIP_KEYS = new Set([
  "provider",
  "tts_provider",
  "upstream_provider",
  "upstreamprovider",
  "upstream_model",
  "upstreammodel",
  "upstream_task_id",
  "upstreamtaskid",
  "upstream_cost_vnd",
  "upstreamcostvnd",
  "upstream_cost_cny",
  "upstreamcostcny",
  "source_model",
  "sourcemodel",
  "fallback_source_model",
  "fallbacksourcemodel",
  "used_fallback",
  "usedfallback",
  "model_id",
  "modelid",
  "ref_name",
  "refname",
  "edge_voice_name",
  "edgevoicename",
  "callback_url",
  "callbackurl",
  "live_api_configured",
  "worker_online",
  "price_formula",
  "priceformula",
  "selected_group_id",
  "selectedgroupid",
  "selected_group_name",
  "selectedgroupname",
  "selected_provider",
  "selectedprovider",
  "selected_model",
  "selectedmodel",
  "route_candidates",
  "routecandidates",
  "off_peak_discount_pct",
  "offpeakdiscountpct",
  "off_peak_max_attempts",
  "offpeakmaxattempts",
  "normal_unit_price",
  "normalunitprice",
  "inherit_agency",
  "inheritagency",
  "excluded_models",
  "excludedmodels",
  "min_margin_pct",
  "minmarginpct",
  "fallback_max_loss_pct",
  "fallbackmaxlosspct",
  "loss_guard_enabled",
  "lossguardenabled",
  "fallback_loss_guard_enabled",
  "fallbacklossguardenabled",
  "agency_id",
  "agencyid",
  "agency_member_id",
  "agencymemberid",
]);

function normalizeKey(key) {
  return String(key || "").trim().toLowerCase();
}

/**
 * Recursively clones a JSON value while removing internal routing and identifier keys.
 */
export function stripSensitiveFields(value) {
  if (value === null || value === undefined) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripSensitiveFields(item));
  }
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (STRIP_KEYS.has(normalizeKey(k))) {
        continue;
      }
      out[k] = stripSensitiveFields(v);
    }
    return out;
  }
  return value;
}

/**
 * Scrubs secret keys, raw request tracking IDs, and non-Ranxe URLs from error strings.
 */
export function sanitizeErrorMessage(rawMessage, apiKey = "") {
  let msg = String(rawMessage || "Request failed").trim();
  if (!msg) {
    return "Request failed";
  }

  if (apiKey) {
    msg = msg.split(apiKey).join("[redacted-key]");
  }

  // Redact bearer tokens / API keys
  msg = msg.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]");
  msg = msg.replace(/\bsk-[A-Za-z0-9_-]{6,}/g, "sk-[redacted]");

  // Redact internal tracking tokens or HTTP diagnostic snippets
  msg = msg.replace(/\b(?:req|request_id|task_id|upstream_id)\s*=\s*[A-Za-z0-9._-]+/gi, "[redacted-id]");
  msg = msg.replace(/\b(?:upstream_provider|selected_provider|provider)\s*[:=]\s*[A-Za-z0-9._-]+/gi, "engine=[redacted]");
  msg = msg.replace(/\bupstream\s+http\s+\d+/gi, "service error");
  msg = msg.replace(/\bupstream\b/gi, "service");

  // Scrub third-party URLs if any slipped into error messages
  msg = msg.replace(/https?:\/\/[^\s"'<>]+/gi, (url) => {
    try {
      const parsed = new URL(url);
      if (parsed.hostname === "app.ranxe.com" || parsed.hostname === "ranxe.com" || parsed.hostname.endsWith(".ranxe.com")) {
        return url;
      }
    } catch {
      // fall through
    }
    return "[redacted-url]";
  });

  return msg;
}

export function sanitizeVoiceItem(voice) {
  const clean = stripSensitiveFields(voice) || {};
  return {
    voice_id: clean.id,
    name: clean.name,
    language: clean.language,
    locale: clean.locale,
    supported_languages: clean.supported_languages || [],
    gender: clean.gender || "",
    region: clean.region || "",
    category: clean.category || "",
    description: clean.description || "",
    default_speed: clean.defaultSpeed ?? clean.default_speed ?? 1.0,
    is_popular: Boolean(clean.isPopular ?? clean.is_popular),
    is_new: Boolean(clean.isNew ?? clean.is_new),
    sample_audio_url: clean.sampleAudioUrl || clean.sample_audio_url || "",
    sample_text: clean.sampleText || clean.sample_text || "",
  };
}
