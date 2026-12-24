import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { RanxeApiError, RanxeClient } from "../src/client.js";

test("RanxeClient converts local reference files to base64 data URIs", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ranxe-mcp-test-"));
  const imgPath = path.join(dir, "sample.png");
  await fs.writeFile(imgPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

  try {
    const client = new RanxeClient({ apiKey: "sk-testkey123456" });
    const resolved = await client.resolveMediaRefs([
      "https://example.com/a.jpg",
      imgPath,
      "data:image/jpeg;base64,/9j/4AAQ",
    ]);

    assert.equal(resolved.length, 3);
    assert.equal(resolved[0], "https://example.com/a.jpg");
    assert.equal(resolved[1], "data:image/png;base64,iVBORw==");
    assert.equal(resolved[2], "data:image/jpeg;base64,/9j/4AAQ");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("RanxeClient strips BOM & sensitive fields and falls back on legacy image GET", async () => {
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(url);
    if (url.endsWith("/v1/images/img_42")) {
      return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
    }
    if (url.includes("/v1/images?limit=50")) {
      return new Response(
        "\uFEFF" +
          JSON.stringify({
            items: [
              {
                id: "img_42",
                status: "completed",
                files: ["/media/img_42_0.webp"],
                provider: "hidden-vendor",
                upstream_model: "hidden-model",
              },
            ],
          }),
        { status: 200 }
      );
    }
    return new Response("{}", { status: 404 });
  };

  const client = new RanxeClient({
    baseUrl: "https://app.ranxe.com",
    apiKey: "sk-testkey123456",
    fetchImpl: fakeFetch,
  });

  const job = await client.getImage("img_42");
  assert.equal(job.id, "img_42");
  assert.equal(job.status, "completed");
  assert.equal("provider" in job, false);
  assert.equal("upstream_model" in job, false);
  assert.equal(calls.length, 2);
});

test("RanxeClient requires RANXE_API_KEY for authenticated calls", async () => {
  const client = new RanxeClient({ apiKey: "" });
  await assert.rejects(
    () => client.getMe(),
    (err) => err instanceof RanxeApiError && err.code === "missing_api_key"
  );
});
