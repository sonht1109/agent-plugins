// Run: node --experimental-strip-types --test test/adapters/pi.test.ts
// Calls the Pi extension handlers through a fake pi.on registry.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import agentGuards from "../../adapters/pi/index.ts";
import { MASKED_SECRETS_RULE } from "../../core/rule.mjs";
import { labelOutput, labels, mixedAssignments, numberedOutput, privateOutput } from "./private-output.mjs";

const SECRET = "S3cr3tP4ssw0rd123";
const PLACEHOLDER = /__SECRET_[A-Z0-9_]+?_[0-9a-f]{12}__/;
const LEGACY = ["__VG", "PASSWORD_VALUE_0123456789ab__"].join("_");

let tmp: string;
let project: string;
const saved: Record<string, string | undefined> = {};
const ENV = ["AGENT_GUARDS_CONFIG_DIR", "SECRETMASK_CONFIG", "SECRETMASK_STATE_DIR"];

before(() => {
  tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "agent-guards-pi-"));
  project = path.join(tmp, "project");
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, ".env"), "x\n");
  fs.writeFileSync(path.join(tmp, "config.json"), "{}");
  for (const name of ENV) saved[name] = process.env[name];
  process.env.AGENT_GUARDS_CONFIG_DIR = path.join(tmp, "config");
  process.env.SECRETMASK_CONFIG = path.join(tmp, "config.json");
  process.env.SECRETMASK_STATE_DIR = path.join(tmp, "state");
});

after(() => {
  for (const name of ENV) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

function setup() {
  const handlers = new Map<string, Function>();
  agentGuards({ on: (name: string, fn: Function) => handlers.set(name, fn) } as any);
  const emit = (name: string, event: any, ctx: any = context("s1")) =>
    handlers.get(name)!(event, ctx);
  return { handlers, emit };
}

const context = (sessionId: string) => ({
  cwd: project,
  sessionManager: { getSessionId: () => sessionId },
});

/** Masks a tool result and returns the placeholder. */
async function maskResult(emit: Function, ctx = context("s1")) {
  const out = await emit(
    "tool_result",
    {
      toolName: "bash",
      toolCallId: "call-1",
      content: [
        { type: "text", text: `DB_PASSWORD=${SECRET}` },
        { type: "image", data: "x", mimeType: "image/png" },
      ],
    },
    ctx,
  );
  assert.equal(out.content.length, 2);
  assert.equal(out.content[1].type, "image");
  const ph = out.content[0].text.split("=")[1];
  assert.match(ph, PLACEHOLDER);
  return ph;
}

test("the extension registers its handlers", () => {
  const { handlers } = setup();
  assert.deepEqual(
    [...handlers.keys()].sort(),
    ["before_agent_start", "context", "tool_call", "tool_result"],
  );
});

test("only the compound credential field is masked in tool results", async () => {
  const { emit } = setup();
  const out = await emit("tool_result", {
    toolName: "bash", toolCallId: "mixed",
    content: [{ type: "text", text: mixedAssignments }],
  });
  assert.ok(out.content[0].text.startsWith(labels + " access_token="));
  assert.match(out.content[0].text, PLACEHOLDER);
});

test("bare and dotted fields do not rewrite text or structured output", async () => {
  const { emit } = setup();
  assert.equal(await emit("tool_result", {
    content: [{ type: "text", text: labelOutput }],
    structuredContent: JSON.parse(labelOutput),
  }), undefined);
});

test("omits config and session dumps in text and structured output", async () => {
  const { emit } = setup();
  for (const [text, expected] of numberedOutput) {
    const out = await emit("tool_result", { content: [{ type: "text", text }] });
    assert.equal(out.content[0].text, expected);
  }
  for (const [json, expected] of privateOutput) {
    const out = await emit("tool_result", {
      content: [{ type: "text", text: json }],
      structuredContent: { data: JSON.parse(json) },
    });
    assert.equal(out.content[0].text, expected);
    assert.equal(out.structuredContent.data, expected);
  }
});

test("tool_call leaves file access to Pi", async () => {
  const { emit } = setup();
  for (const [toolName, input] of [
    ["read", { path: ".env" }],
    ["bash", { command: "cat .env" }],
    ["grep", { pattern: "x", path: "." }],
    ["write", { path: "client.key", content: "sample" }],
  ] as const) {
    assert.equal(await emit("tool_call", { toolName, input }), undefined);
  }
});

test("tool_result masks text; tool_call restores the input in place", async () => {
  const { emit } = setup();
  const ph = await maskResult(emit);
  const clean = { toolCallId: "c2", content: [{ type: "text", text: "nothing" }] };
  assert.equal(await emit("tool_result", clean), undefined);
  assert.equal(await emit("tool_result", { ...clean, structuredContent: { ok: true } }), undefined);
  // structuredContent is masked, and it comes back with content, so Pi keeps it.
  const structured = await emit("tool_result", {
    ...clean,
    structuredContent: { env: [`DB_PASSWORD=${SECRET}`], count: 1 },
  });
  assert.deepEqual(structured.content, clean.content);
  assert.match(structured.structuredContent.env[0], PLACEHOLDER);
  assert.equal(structured.structuredContent.count, 1);

  const input = { command: `echo ${ph}`, timeout: 5 };
  const event = { toolName: "bash", input };
  assert.equal(await emit("tool_call", event), undefined);
  assert.equal(event.input, input);
  assert.deepEqual(input, { command: `echo ${SECRET}`, timeout: 5 });
});

test("an unknown or old placeholder is blocked", async () => {
  const { emit } = setup();
  const ph = await maskResult(emit);
  for (const [command, ctx] of [
    [ph, context("other")],
    [LEGACY, context("s1")],
  ] as const) {
    const out = await emit("tool_call", { toolName: "bash", input: { command } }, ctx);
    assert.equal(out?.block, true);
    assert.match(out.reason, /unknown placeholder/);
  }
});

test("context masks user, assistant, and tool-result messages", async () => {
  const { emit } = setup();
  const ph = await maskResult(emit);
  const messages = [
    { role: "user", content: `password=${SECRET}`, timestamp: 1 },
    {
      role: "assistant",
      timestamp: 2,
      content: [
        { type: "text", text: `password: ${SECRET}` },
        { type: "thinking", thinking: `password=${SECRET}` },
        // The tool_call handler can leave the real value in the stored call.
        { type: "toolCall", id: "t1", name: "bash", arguments: { command: `echo ${SECRET}` } },
      ],
    },
    { role: "toolResult", toolCallId: "call-1", content: [{ type: "text", text: `x ${ph}` }] },
  ];
  const out = await emit("context", { messages });
  assert.doesNotMatch(JSON.stringify(out.messages), new RegExp(SECRET));
  assert.equal(out.messages[1].content[2].arguments.command, `echo ${ph}`);
  assert.equal(out.messages[2].content[0].text, `x ${ph}`);

  const clean = [{ role: "user", content: "hello", timestamp: 3 }];
  assert.equal(await emit("context", { messages: clean }), undefined);
});

test("context sends the input of a restored call as the model wrote it, also after the mapping expires", async (t) => {
  const { emit } = setup();
  const ph = await maskResult(emit);
  const input = { command: `echo ${ph}` };
  assert.equal(await emit("tool_call", { toolName: "bash", toolCallId: "t9", input }), undefined);
  assert.equal(input.command, `echo ${SECRET}`);

  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 2 * 60 * 60 * 1000 });
  const messages = [
    {
      role: "assistant",
      timestamp: 5,
      content: [{ type: "toolCall", id: "t9", name: "bash", arguments: input }],
    },
  ];
  const out = await emit("context", { messages });
  assert.equal(out.messages[0].content[0].arguments.command, `echo ${ph}`);
});

test("before_agent_start adds the rule one time", async () => {
  const { emit } = setup();
  const out = await emit("before_agent_start", { systemPrompt: "base" });
  assert.equal(out.systemPrompt, `base\n\n${MASKED_SECRETS_RULE}`);
  assert.equal(await emit("before_agent_start", { systemPrompt: out.systemPrompt }), undefined);
});

test("handler errors: only a call with a placeholder is blocked", async () => {
  const { emit } = setup();
  const broken = {
    get cwd(): string {
      throw new Error("boom");
    },
  };
  const out = await emit(
    "tool_call",
    { toolName: "bash", input: { command: "echo __SECRET_X_0123456789ab__" } },
    broken,
  );
  assert.equal(out?.block, true);
  assert.match(out.reason, /secretmask error/);
  assert.equal(await emit("tool_call", { toolName: "bash", input: { command: "ls" } }, broken), undefined);
  assert.equal(
    await emit("tool_result", { content: [{ type: "text", text: `DB_PASSWORD=${SECRET}` }] }, broken),
    undefined,
  );
  assert.equal(await emit("context", { messages: [{ role: "user", content: "x" }] }, broken), undefined);
});

test("without a session id, the working folder is the session key", async () => {
  const { emit } = setup();
  const ctx = { cwd: project };
  const ph = await maskResult(emit, ctx as any);
  const input = { command: ph };
  assert.equal(await emit("tool_call", { toolName: "bash", input }, ctx), undefined);
  assert.equal(input.command, SECRET);
});
