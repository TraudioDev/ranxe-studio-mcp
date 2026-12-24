#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { sanitizeErrorMessage } from "./sanitize.js";
import { createRanxeMcpServer } from "./server.js";

const args = process.argv.slice(2);

if (args.includes("--version") || args.includes("-v")) {
  process.stdout.write("ranxe-studio-mcp 1.0.4\n");
  process.exit(0);
}

if (args.includes("--help") || args.includes("-h")) {
  process.stdout.write(
    [
      "ranxe-studio-mcp v1.0.4 — MCP Server for Ranxe Studio",
      "",
      "Environment variables:",
      "  RANXE_API_KEY     Your Ranxe Studio API key (create at https://app.ranxe.com/api)",
      "  RANXE_BASE_URL    Optional API origin (default: https://app.ranxe.com)",
      "  RANXE_OUTPUT_DIR  Optional default local folder for downloaded assets",
      "  RANXE_TIMEOUT_MS  Optional HTTP timeout in ms (default: 120000)",
      "",
      "Quick connect:",
      "  Claude Code: claude mcp add ranxe-studio -e RANXE_API_KEY=sk-... -- npx -y github:TraudioDev/ranxe-studio-mcp",
      "  Codex CLI:   codex mcp add ranxe-studio --env RANXE_API_KEY=sk-... -- npx -y github:TraudioDev/ranxe-studio-mcp",
      "",
      "Docs: https://github.com/TraudioDev/ranxe-studio-mcp",
      "",
    ].join("\n")
  );
  process.exit(0);
}

async function main() {
  const { server } = createRanxeMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error(
    "[ranxe-studio-mcp] fatal:",
    sanitizeErrorMessage(err?.message || err, process.env.RANXE_API_KEY || "")
  );
  process.exit(1);
});
