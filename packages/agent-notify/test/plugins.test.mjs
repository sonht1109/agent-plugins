import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setImmediate as tick } from "node:timers/promises";
import { test } from "node:test";
import pi from "../adapters/pi.js";
import opencode from "../adapters/opencode.js";
import { configPath } from "../core/config.mjs";

process.env.XDG_CONFIG_HOME = mkdtempSync(join(tmpdir(), "notify-plugins-"));
mkdirSync(dirname(configPath()));
writeFileSync(configPath(), JSON.stringify({ botToken: "example", chatId: "123" }));

function capture(t) {
  const sent = [];
  t.mock.method(globalThis, "fetch", async (_, request) => {
    sent.push(JSON.parse(request.body).text);
    return Response.json({ ok: true });
  });
  return sent;
}

test("Pi waits for settlement, keeps prompts and failures distinct and ignores shutdown", async (t) => {
  const sent = capture(t);
  const handlers = {};
  const on = (name, fn) => { handlers[name] = fn; };
  pi({ on, events: { on } });
  const emit = (name, fields) => handlers[name]({ ...fields }, { cwd: "/tmp/project" });
  const end = (stopReason) => emit("agent_end", { messages: [{
    role: "assistant", stopReason, errorMessage: "Run failed",
    content: [{ type: "thinking", text: "private" }, { type: "text", text: "Answer" }],
  }] });
  emit("session_start");
  emit("agent_start");
  emit("ui_prompt_start", { kind: "confirm", title: "Allow?" });
  emit("rpiv:ask-user:prompt", { questions: [{ question: "Pick", options: ["A", "B"] }] });
  emit("ui_prompt_start", { kind: "custom" });
  end("error");
  emit("agent_start");
  end("stop");
  emit("agent_settled");
  emit("agent_settled");
  end("error");
  emit("agent_settled");
  end("aborted");
  emit("agent_settled", { aborted: true });
  emit("session_compact_failed", { errorMessage: "Compact failed" });
  emit("session_compact_failed", { errorMessage: "Aborted", aborted: true });
  end("stop");
  emit("session_shutdown", { reason: "quit" });
  emit("agent_settled");
  emit("ui_prompt_start", { kind: "confirm" });
  await tick();
  assert.equal(sent.length, 5);
  assert.ok(sent.every((message) => message.endsWith("\n\n/tmp/project")));
  assert.ok(sent.every((message) => message.includes(` · Pi · ${hostname()}\n\n`)));
  assert.match(sent[0], /Permission needed.*\n\nAllow/);
  assert.match(sent[1], /Question.*\n\nPick\n• A\n• B/);
  assert.match(sent[2], /Finished.*\n\nAnswer\n\n/);
  assert.match(sent[3], /Failed.*\n\nRun failed/);
  assert.match(sent[4], /Compact failed/);
});

test("OpenCode 1 sends a single completed message per turn and suppresses idle after errors", async (t) => {
  const sent = capture(t);
  const { event } = await opencode.server({ directory: "/tmp/one" });
  const emit = (type, properties) => event({ event: { type, properties } });
  const sessionID = "a";
  const info = { id: "m", role: "assistant", sessionID };
  await emit("session.idle", { sessionID });
  await emit("permission.asked", { sessionID, permission: "edit" });
  await emit("question.asked", { sessionID, questions: [{ question: "Why?" }] });
  await emit("message.updated", { info });
  const part = { id: "p", sessionID, messageID: "m", type: "text", text: "Partial" };
  await emit("message.part.updated", { part });
  await emit("message.part.updated", { part: { ...part, text: "Done" } });
  await emit("message.updated", { info: { ...info, time: { completed: 1 } } });
  await emit("session.idle", { sessionID });
  await emit("session.idle", { sessionID });
  await emit("session.error", { sessionID, error: { name: "APIError", data: { message: "Failed run" } } });
  await emit("session.idle", { sessionID });
  await emit("session.error", { sessionID, error: { name: "MessageAbortedError" } });
  await emit("session.deleted", { info: { id: sessionID } });
  await tick();
  assert.equal(sent.length, 4);
  assert.ok(sent.every((message) => message.includes(` · OpenCode · ${hostname()}\n\n`)));
  assert.match(sent[0], /Permission needed.*\n\nedit/);
  assert.match(sent[1], /Question.*\n\nWhy/);
  assert.match(sent[2], /Finished.*\n\nDone\n\n\/tmp\/one$/);
  assert.match(sent[3], /Failed run/);
});

test("OpenCode 2 isolates sessions, ignores interruptions, stops listening on cleanup", async (t) => {
  const sent = capture(t);
  let signal;
  async function* subscribe(options) {
    signal = options.signal;
    const item = (type, sessionID, extra) => ({ type, data: { sessionID, ...extra } });
    yield item("session.execution.started", "s");
    yield item("permission.asked", "s", { action: "shell" });
    yield { type: "form.created", data: { form: { sessionID: "s", fields: [
      { title: "Pick", options: [{ label: "First" }] }, { title: "Hidden", hidden: true },
    ] } } };
    yield item("session.text.ended", "s", { text: "Earlier" });
    yield item("session.step.started", "s");
    yield item("session.text.ended", "s", { text: "Answer" });
    yield item("session.execution.started", "b");
    yield item("session.text.ended", "b", { text: "Other" });
    yield item("session.execution.interrupted", "b", { reason: "shutdown" });
    yield item("session.execution.succeeded", "s");
    yield item("session.execution.failed", "s", { error: { message: "Quota" } });
    yield item("session.deleted", "s");
  }
  const cleanup = opencode.setup({ event: { subscribe }, location: { directory: "/tmp/project" } });
  await tick();
  cleanup();
  assert.equal(signal.aborted, true);
  assert.equal(sent.length, 4);
  assert.ok(sent.every((message) => message.includes(` · OpenCode · ${hostname()}\n\n`)));
  assert.match(sent[0], /Permission needed.*\n\nshell/);
  assert.match(sent[1], /Pick\n• First\n\n/);
  assert.match(sent[2], /Finished.*\n\nAnswer\n\n\/tmp\/project$/);
  assert.match(sent[3], /Failed.*\n\nQuota/);
});

test("Pi and OpenCode share custom message and icon settings", async (t) => {
  const sent = capture(t);
  const config = { botToken: "example", chatId: "123" };
  t.after(() => writeFileSync(configPath(), JSON.stringify(config)));
  writeFileSync(configPath(), JSON.stringify({
    ...config, format: "{icon} **{source}**\n{body}", icons: { permission: "🔑" },
  }));
  const handlers = {};
  pi({ on(name, fn) { handlers[name] = fn; } });
  handlers.ui_prompt_start({ kind: "confirm", title: "Allow?" }, { cwd: "/tmp/project" });
  const { event } = await opencode.server({ directory: "/tmp/one" });
  await event({ event: { type: "permission.asked", properties: { sessionID: "s", permission: "edit" } } });
  await tick();
  assert.deepEqual(sent, ["🔑 Pi\nAllow?", "🔑 OpenCode\nedit"]);
});
