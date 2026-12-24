import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { sanitizeErrorMessage, stripSensitiveFields } from "./sanitize.js";

const DEFAULT_BASE_URL = "https://app.ranxe.com";
const DEFAULT_TIMEOUT_MS = 120_000;
const CATALOG_TTL_MS = 15_000;

const MIME_MAP = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
};

const MAX_LOCAL_REF_BYTES = 25 * 1024 * 1024;

export class RanxeApiError extends Error {
  constructor(status, code, message, body = null) {
    super(message);
    this.name = "RanxeApiError";
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export class RanxeClient {
  constructor(options = {}) {
    this.baseUrl = String(options.baseUrl || process.env.RANXE_BASE_URL || DEFAULT_BASE_URL)
      .trim()
      .replace(/\/+$/, "");
    this.apiKey = String(options.apiKey || process.env.RANXE_API_KEY || "").trim();
    this.timeoutMs = Number(options.timeoutMs || process.env.RANXE_TIMEOUT_MS || DEFAULT_TIMEOUT_MS);
    this.outputDir = String(options.outputDir || process.env.RANXE_OUTPUT_DIR || "").trim();
    this.fetchImpl = options.fetchImpl || globalThis.fetch;

    this._modelsCache = null;
    this._modelsCacheAt = 0;
    this._pricesCache = null;
    this._pricesCacheAt = 0;
  }

  requireApiKey() {
    if (!this.apiKey) {
      throw new RanxeApiError(
        401,
        "missing_api_key",
        `RANXE_API_KEY is not configured. Create an API key at ${this.baseUrl}/api and set RANXE_API_KEY in your MCP environment.`
      );
    }
  }

  async request(method, reqPath, { auth = true, query = null, body = null, raw = false } = {}) {
    if (auth) {
      this.requireApiKey();
    }

    const url = new URL(this.baseUrl + reqPath);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== "") {
          url.searchParams.set(k, String(v));
        }
      }
    }

    const headers = {};
    if (auth) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    if (body !== null && body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    for (let attempt = 0; attempt < 4; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      let res;
      try {
        res = await this.fetchImpl(url.toString(), {
          method,
          headers,
          body: body !== null && body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timer);
        if (attempt < 2) {
          await sleep(1000 * (attempt + 1));
          continue;
        }
        throw new RanxeApiError(
          0,
          "network_error",
          sanitizeErrorMessage(err?.message || "Network connection failed", this.apiKey)
        );
      }
      clearTimeout(timer);

      if (res.status === 429 && attempt < 3) {
        const retryAfter = Number(res.headers.get("retry-after") || 0);
        const waitMs = retryAfter > 0 ? Math.min(retryAfter * 1000, 15000) : 2000 * (attempt + 1);
        await sleep(waitMs);
        continue;
      }

      if (raw) {
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          throw new RanxeApiError(
            res.status,
            "http_error",
            sanitizeErrorMessage(`HTTP ${res.status}: ${text.slice(0, 200)}`, this.apiKey)
          );
        }
        return res;
      }

      const rawText = await res.text();
      const cleanedText = rawText.replace(/^\uFEFF/, "");
      let parsed = null;
      try {
        parsed = cleanedText ? JSON.parse(cleanedText) : {};
      } catch {
        parsed = { message: cleanedText.slice(0, 300) };
      }

      if (!res.ok) {
        const code = parsed?.error || `http_${res.status}`;
        const msg = sanitizeErrorMessage(parsed?.message || parsed?.error || `HTTP ${res.status}`, this.apiKey);
        throw new RanxeApiError(res.status, code, msg, stripSensitiveFields(parsed));
      }

      return stripSensitiveFields(parsed);
    }

    throw new RanxeApiError(429, "rate_limited", "Rate limited by Ranxe API. Please retry shortly.");
  }

  async getHealth() {
    return this.request("GET", "/healthz", { auth: false });
  }

  async getMe() {
    return this.request("GET", "/v1/me", { auth: true });
  }

  async getModels({ refresh = false } = {}) {
    const now = Date.now();
    if (!refresh && this._modelsCache && now - this._modelsCacheAt < CATALOG_TTL_MS) {
      return this._modelsCache;
    }
    const data = await this.request("GET", "/v1/models", { auth: false });
    this._modelsCache = data;
    this._modelsCacheAt = now;
    return data;
  }

  async getPrices({ refresh = false } = {}) {
    const now = Date.now();
    if (!refresh && this._pricesCache && now - this._pricesCacheAt < CATALOG_TTL_MS) {
      return this._pricesCache;
    }
    const data = await this.request("GET", "/v1/prices", { auth: true });
    this._pricesCache = data;
    this._pricesCacheAt = now;
    return data;
  }

  async getVoices({ language = "all" } = {}) {
    return this.request("GET", "/v1/tts/voices", {
      auth: false,
      query: language ? { language } : null,
    });
  }

  async quoteVideoServer(payload) {
    try {
      return await this.request("POST", "/v1/videos/quote", { auth: true, body: payload });
    } catch (err) {
      if (err instanceof RanxeApiError && err.status === 404) {
        return null;
      }
      throw err;
    }
  }

  normalizeMediaUrl(fileRef) {
    const ref = String(fileRef || "").trim();
    if (!ref) return "";
    if (/^https?:\/\//i.test(ref)) return ref;
    return `${this.baseUrl}${ref.startsWith("/") ? "" : "/"}${ref}`;
  }

  enrichJobMediaUrls(job) {
    if (!job || typeof job !== "object") return job;
    const out = { ...job };
    if (typeof out.file === "string" && out.file) {
      out.file_url = this.normalizeMediaUrl(out.file);
    }
    if (Array.isArray(out.files) && out.files.length > 0) {
      out.file_urls = out.files.map((f) => this.normalizeMediaUrl(f));
    }
    return out;
  }

  /**
   * Resolves media references: accepts http(s):// URLs, data: URIs, or local file paths.
   */
  async resolveMediaRefs(refs = []) {
    if (!Array.isArray(refs) || refs.length === 0) return [];
    const out = [];
    for (const ref of refs) {
      const s = String(ref || "").trim();
      if (!s) continue;
      if (/^https?:\/\//i.test(s) || /^data:/i.test(s)) {
        out.push(s);
        continue;
      }
      // Treat as local filesystem path
      const resolved = path.resolve(s);
      let stat;
      try {
        stat = await fsp.stat(resolved);
      } catch {
        throw new RanxeApiError(
          400,
          "local_file_not_found",
          `Reference file not found: ${s}`
        );
      }
      if (!stat.isFile()) {
        throw new RanxeApiError(400, "invalid_local_file", `Reference path is not a file: ${s}`);
      }
      if (stat.size > MAX_LOCAL_REF_BYTES) {
        throw new RanxeApiError(
          400,
          "reference_file_too_large",
          `Reference file "${path.basename(resolved)}" exceeds ${Math.round(MAX_LOCAL_REF_BYTES / (1024 * 1024))} MB limit for inline upload; please host it at a public https:// URL.`
        );
      }
      const ext = path.extname(resolved).toLowerCase();
      const mime = MIME_MAP[ext] || "application/octet-stream";
      const buf = await fsp.readFile(resolved);
      out.push(`data:${mime};base64,${buf.toString("base64")}`);
    }
    return out;
  }

  async createVideo(payload) {
    const body = { ...payload };
    if (body.images) body.images = await this.resolveMediaRefs(body.images);
    if (body.videos) body.videos = await this.resolveMediaRefs(body.videos);
    if (body.audios) body.audios = await this.resolveMediaRefs(body.audios);
    return this.request("POST", "/v1/videos", { auth: true, body });
  }

  async createVideoBatch(items) {
    const resolvedItems = [];
    for (const it of items) {
      const copy = { ...it };
      if (copy.images) copy.images = await this.resolveMediaRefs(copy.images);
      if (copy.videos) copy.videos = await this.resolveMediaRefs(copy.videos);
      if (copy.audios) copy.audios = await this.resolveMediaRefs(copy.audios);
      resolvedItems.push(copy);
    }
    return this.request("POST", "/v1/videos/batch", {
      auth: true,
      body: { items: resolvedItems },
    });
  }

  async getVideo(id) {
    return this.request("GET", `/v1/videos/${encodeURIComponent(id)}`, { auth: true });
  }

  async listVideos({ status, limit = 20, offset = 0 } = {}) {
    return this.request("GET", "/v1/videos", {
      auth: true,
      query: { status, limit, offset },
    });
  }

  async cancelVideo(id) {
    return this.request("DELETE", `/v1/videos/${encodeURIComponent(id)}`, { auth: true });
  }

  async createImage(payload) {
    const body = { ...payload };
    if (body.images) body.images = await this.resolveMediaRefs(body.images);
    return this.request("POST", "/v1/images", { auth: true, body });
  }

  async listImages({ limit = 12 } = {}) {
    return this.request("GET", "/v1/images", { auth: true, query: { limit } });
  }

  async getImage(id) {
    try {
      return await this.request("GET", `/v1/images/${encodeURIComponent(id)}`, { auth: true });
    } catch (err) {
      if (err instanceof RanxeApiError && err.status === 404) {
        const list = await this.listImages({ limit: 50 });
        const found = (list.items || []).find((it) => it.id === id);
        if (found) return found;
      }
      throw err;
    }
  }

  async createVoice(payload) {
    return this.request("POST", "/v1/tts", { auth: true, body: payload });
  }

  async listVoicesJobs({ limit = 24 } = {}) {
    return this.request("GET", "/v1/tts", { auth: true, query: { limit } });
  }

  async getVoice(id) {
    return this.request("GET", `/v1/tts/${encodeURIComponent(id)}`, { auth: true });
  }

  async waitForJob(fetcher, { intervalMs = 5000, timeoutMs = 300_000 } = {}) {
    const started = Date.now();
    let latest = null;
    while (true) {
      latest = await fetcher();
      if (latest && ["completed", "failed", "cancelled"].includes(latest.status)) {
        return { timed_out: false, job: latest };
      }
      if (Date.now() - started >= timeoutMs) {
        return { timed_out: true, job: latest };
      }
      const elapsed = Date.now() - started;
      const delay = elapsed > 60_000 ? Math.max(intervalMs, 8000) : intervalMs;
      await sleep(Math.min(delay, Math.max(500, timeoutMs - elapsed)));
    }
  }

  resolveSavePath(saveTo, defaultFilename) {
    const baseTarget = saveTo || this.outputDir;
    if (!baseTarget) return null;
    const abs = path.resolve(baseTarget);
    const hasExt = Boolean(path.extname(abs));
    if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
      return path.join(abs, defaultFilename);
    }
    if (!hasExt || baseTarget.endsWith("/") || baseTarget.endsWith("\\")) {
      return path.join(abs, defaultFilename);
    }
    return abs;
  }

  async downloadFromJob({ kind, id, fileUrl, saveTo, index = 0, extFallback = ".bin" }) {
    let urlPath = null;
    if (kind === "video") urlPath = `/v1/videos/${encodeURIComponent(id)}/file`;
    if (kind === "image") urlPath = `/v1/images/${encodeURIComponent(id)}/file?index=${index}`;
    if (kind === "voice") urlPath = `/v1/tts/${encodeURIComponent(id)}/file`;

    let res = null;
    if (urlPath) {
      try {
        res = await this.request("GET", urlPath, { auth: true, raw: true });
      } catch (err) {
        if (!(err instanceof RanxeApiError && (err.status === 404 || err.status === 409)) || !fileUrl) {
          throw err;
        }
      }
    }

    if (!res && fileUrl) {
      const targetUrl = /^https?:\/\//i.test(fileUrl)
        ? fileUrl
        : `${this.baseUrl}${fileUrl.startsWith("/") ? "" : "/"}${fileUrl}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const directRes = await this.fetchImpl(targetUrl, { method: "GET", signal: controller.signal });
        if (!directRes.ok) {
          throw new RanxeApiError(directRes.status, "download_failed", `Download failed (HTTP ${directRes.status})`);
        }
        res = directRes;
      } finally {
        clearTimeout(timer);
      }
    }

    if (!res) {
      throw new RanxeApiError(404, "file_unavailable", "Output file is not ready or unavailable.");
    }

    const urlExt = fileUrl ? path.extname(fileUrl.split("?")[0]) : "";
    const ext = urlExt || extFallback;
    const suffix = kind === "image" && index > 0 ? `_${index}` : "";
    const targetPath = this.resolveSavePath(saveTo, `${id}${suffix}${ext}`);
    if (!targetPath) {
      throw new RanxeApiError(400, "missing_save_path", "Specify save_to or set RANXE_OUTPUT_DIR to save files locally.");
    }

    await fsp.mkdir(path.dirname(targetPath), { recursive: true });
    const arrayBuf = await res.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    await fsp.writeFile(targetPath, buf);

    return {
      saved_path: targetPath,
      bytes: buf.length,
    };
  }
}

export function generateClientRef(prefix = "mcp") {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
