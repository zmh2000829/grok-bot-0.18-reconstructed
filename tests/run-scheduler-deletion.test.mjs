import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function loadModule() {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "grok-run-scheduler-"));
  const output = path.join(temporary, "run-scheduler.mjs");
  await build({
    entryPoints: [path.join(repoRoot, "source/host/extensions/transcript/run-scheduler.ts")],
    outfile: output,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
  });
  const module = await import(`${pathToFileURL(output).href}?${Date.now()}`);
  return { module, dispose: () => rm(temporary, { recursive: true, force: true }) };
}

test("deleting an agent detaches a wedged active run and releases scheduler waiters", async () => {
  const loaded = await loadModule();
  try {
    const scheduler = new loaded.module.SandRunScheduler({
      watchdogMs: 60_000,
      watchdogGraceMs: 60_000,
      interruptWedgedRun: () => false,
      telemetry: { onAccepted() {}, onDequeued() {}, onWatchdog() {} },
    });
    const run = scheduler.enqueue("agent", () => new Promise(() => {}), {
      lane: "user",
      source: "test",
    });
    await new Promise(resolve => setImmediate(resolve));
    const drained = scheduler.drain("agent");
    assert.equal(scheduler.detachAgent("agent"), true);
    await Promise.all([run, drained]);
    assert.deepEqual(scheduler.getDiagnostics(), []);
    assert.equal(scheduler.detachAgent("agent"), false);
  } finally {
    await loaded.dispose();
  }
});
