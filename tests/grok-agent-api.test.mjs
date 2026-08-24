import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { build } from "esbuild";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function loadModule() {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "grok-agent-api-"));
  const output = path.join(temporary, "grok-agent-api.mjs");
  await build({
    entryPoints: [path.join(repoRoot, "source/host/grok-agent-api.ts")],
    outfile: output,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
  });
  const module = await import(`${pathToFileURL(output).href}?${Date.now()}`);
  return { module, dispose: () => rm(temporary, { recursive: true, force: true }) };
}

function responseRecorder() {
  const state = { status: 0, headers: {}, chunks: [], ended: false };
  return {
    state,
    response: {
      writeHead(status, headers) { state.status = status; state.headers = headers; },
      write(chunk) { state.chunks.push(String(chunk)); return true; },
      end(chunk) { if (chunk != null) state.chunks.push(String(chunk)); state.ended = true; },
    },
  };
}

function request(headers = {}) {
  return { method: "POST", headers };
}

function mockApi(initialTranscript = []) {
  const calls = [];
  let transcript = [...initialTranscript];
  return {
    calls,
    api: {
      async createAgent(args) {
        calls.push(["createAgent", args]);
        return { agent: { id: "agent-created" }, transcript: [] };
      },
      async getAgentTranscript(args) {
        calls.push(["getAgentTranscript", args]);
        return transcript;
      },
      async sendPrompt(args) {
        calls.push(["sendPrompt", args]);
        transcript = [
          ...transcript,
          { id: "u1", kind: "message", role: "user", content: args.prompt },
          { id: "a1", kind: "message", role: "assistant", content: "Agent completed with tools." },
          { id: "s1", kind: "send-message", message: { type: "text", content: "Agent completed with tools." } },
        ];
        return { accepted: true };
      },
    },
  };
}

test("Responses API creates a persistent Grok agent and awaits its full turn", async () => {
  const loaded = await loadModule();
  try {
    const mocks = mockApi();
    const recorder = responseRecorder();
    const body = JSON.stringify({ model: "grok-bot-agent", input: "inspect the workspace", metadata: { agent_name: "Build agent" } });
    await loaded.module.handleGrokAgentApi(mocks.api, request(), recorder.response, new URL("http://localhost/v1/responses"), async () => body);
    assert.equal(recorder.state.status, 200);
    const result = JSON.parse(recorder.state.chunks.join(""));
    assert.equal(result.output_text, "Agent completed with tools.");
    assert.equal(result.grok_agent_id, "agent-created");
    assert.equal(recorder.state.headers["x-grok-agent-id"], "agent-created");
    assert.equal(mocks.calls[0][0], "createAgent");
    const sent = mocks.calls.find(([name]) => name === "sendPrompt")[1];
    assert.equal(sent.agentId, "agent-created");
    assert.equal(sent.awaitTurn, true);
    assert.equal(sent.directAddressedAcceptance, true);
  } finally {
    await loaded.dispose();
  }
});

test("Chat Completions reuses x-grok-agent-id and avoids replaying prior assistant history", async () => {
  const loaded = await loadModule();
  try {
    const mocks = mockApi([
      { id: "prior-u", kind: "message", role: "user", content: "remember blue" },
      { id: "prior-a", kind: "send-message", message: { type: "text", content: "I will remember blue." } },
    ]);
    const recorder = responseRecorder();
    const body = JSON.stringify({ model: "grok-bot-agent", messages: [
      { role: "system", content: "Be concise." },
      { role: "user", content: "old question" },
      { role: "assistant", content: "old answer" },
      { role: "user", content: "new question" },
    ] });
    await loaded.module.handleGrokAgentApi(mocks.api, request({ "x-grok-agent-id": "existing-agent" }), recorder.response, new URL("http://localhost/v1/chat/completions"), async () => body);
    assert.equal(mocks.calls.some(([name]) => name === "createAgent"), false);
    const sent = mocks.calls.find(([name]) => name === "sendPrompt")[1];
    assert.equal(sent.agentId, "existing-agent");
    assert.match(sent.prompt, /system instruction/);
    assert.match(sent.prompt, /new question/);
    assert.doesNotMatch(sent.prompt, /old question|old answer/);
    assert.match(sent.modelPromptOverride, /remember blue/);
    assert.match(sent.modelPromptOverride, /I will remember blue/);
    assert.match(sent.modelPromptOverride, /new question/);
    const result = JSON.parse(recorder.state.chunks.join(""));
    assert.equal(result.choices[0].message.content, "Agent completed with tools.");
  } finally {
    await loaded.dispose();
  }
});

test("streaming Chat Completions emits OpenAI data frames and the agent id", async () => {
  const loaded = await loadModule();
  try {
    const mocks = mockApi();
    const recorder = responseRecorder();
    const body = JSON.stringify({ model: "grok-bot-agent", stream: true, messages: [{ role: "user", content: "stream it" }] });
    await loaded.module.handleGrokAgentApi(mocks.api, request(), recorder.response, new URL("http://localhost/v1/chat/completions"), async () => body);
    assert.equal(recorder.state.headers["content-type"], "text/event-stream");
    assert.equal(recorder.state.headers["x-grok-agent-id"], "agent-created");
    const stream = recorder.state.chunks.join("");
    assert.match(stream, /Agent completed with tools\./);
    assert.match(stream, /data: \[DONE\]/);
  } finally {
    await loaded.dispose();
  }
});
