import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function loadModule() {
  const directory = await mkdtemp(path.join(tmpdir(), "grok-resync-test-"));
  const output = path.join(directory, "coordinator-resync.mjs");
  await build({ entryPoints: [path.join(repoRoot, "source/electron-main/coordinator/coordinator-resync.ts")], bundle: true, platform: "node", format: "esm", target: "node26", outfile: output });
  return await import(pathToFileURL(output).href);
}

test("coordinator startup resync pushes persisted Router provider, endpoint, and model", async () => {
  const { createCoordinatorResyncChain } = await loadModule();
  const updates = [];
  const chain = createCoordinatorResyncChain({
    legs: { async getHostSettings() { return {}; }, async setHostSettings(update) { updates.push(update); return update; } },
    getMcpCustomInstructionsAccountScope: () => null,
    getMcpCustomInstructionsByServerId: () => ({}),
    getMcpDisabledToolsByServerId: () => ({}),
    setMcpCustomInstructionsByServerId() {},
    setMcpDisabledToolsByServerId() {},
    detectTimeZone: () => "Asia/Taipei",
    getUserTimeZoneOverride: () => undefined,
    getComputerUseModel: () => null,
    getAutoReviewInstructions: () => ({}),
    getLocalToolPermission: () => "ask",
    getWebauthnProxyEnabled: () => true,
    getFeatureFlagOverrides: () => ({}),
    getInferenceProvider: () => "openrouter",
    getInferenceBaseUrl: () => "http://127.0.0.1:8888/v1",
    getInferenceModel: () => "Deepseek-V4-Flash-0731",
    async pushBoxSecrets() {},
    async syncWindowFocused() {},
  });
  await chain.onTransportConnected();
  assert.deepEqual(updates.find((update) => update.inferenceProvider != null), {
    inferenceProvider: "openrouter",
    inferenceBaseUrl: "http://127.0.0.1:8888/v1",
    inferenceModel: "Deepseek-V4-Flash-0731",
  });
});
