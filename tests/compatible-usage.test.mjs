import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function loadModule() {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "grok-compatible-usage-"));
  const output = path.join(temporary, "compatible-usage.mjs");
  await build({
    entryPoints: [path.join(repoRoot, "source/host/extensions/inference/compatible-usage.ts")],
    outfile: output,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
  });
  const module = await import(`${pathToFileURL(output).href}?${Date.now()}`);
  return { module, dispose: () => rm(temporary, { recursive: true, force: true }) };
}

test("compatible providers cannot persist NaN token counts", async () => {
  const loaded = await loadModule();
  try {
    assert.deepEqual(
      loaded.module.sanitizeCompatibleUsage({
        promptTokens: Number.NaN,
        completionTokens: undefined,
        totalTokens: Number.NaN,
      }),
      { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    );
    assert.deepEqual(
      loaded.module.sanitizeCompatibleUsage({
        promptTokens: 12.9,
        completionTokens: 3,
        totalTokens: Number.NaN,
      }),
      { promptTokens: 12, completionTokens: 3, totalTokens: 15 },
    );
  } finally {
    await loaded.dispose();
  }
});
