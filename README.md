# Ranxe Studio MCP (`ranxe-studio-mcp`)

Official **Model Context Protocol (MCP)** server for **[Ranxe Studio](https://app.ranxe.com)** — generate AI videos, AI images, and multi-region AI voices directly inside **Claude**, **Codex**, and **Antigravity** with pre-flight cost validation, concurrency awareness, local reference uploads, and automatic file downloads.

---

## Features

- **Video Generation & Batch Control**
  - Single video (`ranxe_create_video`) and batch submission up to 100 items (`ranxe_create_video_batch`, with optional `wait_for_completion` & `save_to` auto-download).
  - Supports up to 4K (`2160p`) output (model-dependent), reference images (up to 50 on supported models), videos, audios (accepts `https://` URLs, `data:` URIs, **and local file paths**), plus `first_frame` / `first_last` frame modes and optional `off_peak` lower-price / longer-wait mode when enabled on your account.
  - Idempotency via `client_ref`, price locking via `expected_unit_price`, batch `max_total_cost_vnd` safety caps, status polling, and queued job cancellation with automatic wallet refund (`ranxe_cancel_video`).
- **Image Generation & Editing**
  - Generate 1–4 images per call (`ranxe_create_image`) with optional local or URL reference images, wait for completion, and save directly to disk.
- **Multi-Region AI Voiceover**
  - Browse Vietnamese (Northern / Central / Southern) and English voices (`ranxe_list_models(kind="voice")`), synthesize MP3/WAV with `0.5x–2.0x` speed control (`ranxe_create_voice`), and download audio files locally.
- **Cost & Concurrency Safety**
  - `ranxe_account_status` checks wallet balance (VND) and available concurrent slots before running jobs.
  - `ranxe_quote_cost` validates resolution, duration, aspect ratio, reference limits, and calculates exact VND cost before spending.
- **Strict Confidentiality**
  - Internal routing metadata and backend model identifiers are strictly isolated on Ranxe servers and stripped from every MCP response and error message.
  - Your API key is read only from local environment variables (`RANXE_API_KEY`) and never echoed or logged.

---

## Quick Setup (Node.js >= 18)

1. Sign in at **[https://app.ranxe.com/api](https://app.ranxe.com/api)** and create an API key (`sk-...`).
2. Add `ranxe-studio` to your AI client using `npx -y github:TraudioDev/ranxe-studio-mcp` (no manual clone or build needed).

### 1. Claude Code (CLI)

```bash
claude mcp add ranxe-studio -e RANXE_API_KEY=sk-your-ranxe-api-key -- npx -y github:TraudioDev/ranxe-studio-mcp
```

### 2. Claude Desktop

Add to `claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`, Windows: `%APPDATA%\Claude\claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "ranxe-studio": {
      "command": "npx",
      "args": ["-y", "github:TraudioDev/ranxe-studio-mcp"],
      "env": {
        "RANXE_API_KEY": "sk-your-ranxe-api-key"
      }
    }
  }
}
```

### 3. OpenAI Codex (CLI / TOML)

Via CLI:

```bash
codex mcp add ranxe-studio --env RANXE_API_KEY=sk-your-ranxe-api-key -- npx -y github:TraudioDev/ranxe-studio-mcp
```

Or add to `~/.codex/config.toml`:

```toml
[mcp_servers.ranxe-studio]
command = "npx"
args = ["-y", "github:TraudioDev/ranxe-studio-mcp"]

[mcp_servers.ranxe-studio.env]
RANXE_API_KEY = "sk-your-ranxe-api-key"
```

### 4. Antigravity

Add to `mcp_config.json` (e.g. `~/.gemini/antigravity/mcp_config.json`):

```json
{
  "mcpServers": {
    "ranxe-studio": {
      "command": "npx",
      "args": ["-y", "github:TraudioDev/ranxe-studio-mcp"],
      "env": {
        "RANXE_API_KEY": "sk-your-ranxe-api-key",
        "RANXE_BASE_URL": "https://app.ranxe.com"
      }
    }
  }
}
```

---

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `RANXE_API_KEY` | Yes (for paid/account tools) | — | Your Ranxe Studio API key (`sk-...`). |
| `RANXE_BASE_URL` | No | `https://app.ranxe.com` | Ranxe Studio server origin. |
| `RANXE_OUTPUT_DIR` | No | — | Default local directory to auto-save completed downloads when `wait_for_completion=true`. |
| `RANXE_TIMEOUT_MS` | No | `120000` | HTTP request timeout in milliseconds. |

---

## Available MCP Tools

| Tool | Purpose |
| --- | --- |
| `ranxe_account_status` | Check wallet balance (VND), active orders, available concurrency slots, `off_peak_available`, and sandbox flag. |
| `ranxe_list_models` | List & filter available video models, image models, and AI voices with constraints and VND pricing. |
| `ranxe_quote_cost` | Validate parameters (including 4K & model-specific frame rules) and calculate exact VND cost + affordability before submitting. |
| `ranxe_create_video` | Create 1 AI video (supports local ref files up to 50 images, idempotency, price lock, optional wait & MP4 download). |
| `ranxe_create_video_batch` | Submit 1–100 video jobs in one call with a `max_total_cost_vnd` safety budget cap and optional wait & download. |
| `ranxe_get_video` | Check video job status/progress, optionally wait until done, and save MP4 locally. |
| `ranxe_list_videos` | List recent video jobs. |
| `ranxe_cancel_video` | Cancel a `queued` video job and receive an automatic wallet refund. |
| `ranxe_create_image` | Generate or edit 1–4 AI images (supports local reference images, optional wait & download). |
| `ranxe_get_image` | Check image job status, optionally wait, and save output files locally. |
| `ranxe_list_images` | List recent image jobs. |
| `ranxe_create_voice` | Synthesize AI speech (MP3/WAV, `0.5x–2.0x`), optionally wait & download locally. |
| `ranxe_get_voice` | Check voice job status, optionally wait, and download audio locally. |
| `ranxe_list_voice_jobs` | List recent voiceover jobs. |
| `ranxe_download_media` | Download the output file from any completed video, image, or voice job to a local path. |

---

## Local Development & Testing

```bash
git clone https://github.com/TraudioDev/ranxe-studio-mcp.git
cd ranxe-studio-mcp
npm install
npm test
```

## License

MIT
