import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { sampleCodexInput } from "../cli/sample.mjs";
import { buildCodexData } from "../core/sources/codex.mjs";
import { NOW, ROOT, renderWidget, tempDir } from "./helpers.mjs";

test("Codex separates context, cumulative usage and cache reads, with session fallback for turn", () => {
  const state = sampleCodexInput("/workspace/project", NOW);
  const data = buildCodexData(state, {}, NOW);
  assert.equal(data.cwd, "/workspace/project");
  assert.equal(data.sessionId, state.thread.id);
  assert.equal(data.sessionName, "sample thread");
  assert.equal(data.provider, "openai");
  assert.equal(data.thinkingLevel, "high");
  assert.equal(data.version, "0.179.0");
  assert.deepEqual(data.tokens, { input: 100000, output: 1200, freshInput: 15000, cacheRead: 80000, cacheWrite: 5000 });
  const show = (type, opts = {}) => renderWidget(type, { raw: true, ...opts }, {}, { data });
  assert.equal(show("total-tokens"), "101.2k");
  assert.equal(show("context-length"), "45k");
  assert.equal(show("context"), "22.5%");
  assert.equal(show("cache-hit-rate", { cacheHitSource: "turn" }), "80.0%");
  assert.equal(show("cost"), "$0.4321");
  assert.equal(show("rate-limit"), "5h 42% (2h10m) · 7d 18% (3d)");
  assert.equal(show("rate-limit", { style: "remaining", showReset: false }), "5h 58% left · 7d 82% left");
});

test("Codex handles partial and absent fields without inventing usage or reset times", () => {
  const empty = buildCodexData({}, {}, NOW);
  for (const type of [
    "tokens",
    "input-tokens",
    "total-tokens",
    "cache-read",
    "cache-hit-rate",
    "rate-limit",
    "cost",
    "total-time",
    "session-start",
    "last-activity",
  ]) {
    assert.equal(renderWidget(type, { raw: true }, {}, { data: empty }), "", type);
  }
  const data = buildCodexData(
    {
      thread: {
        model: { id: "fallback" },
        usage: {
          context: { used_tokens: 0, used_percentage: 0 },
          cost: { total_credits: 3.5 },
        },
      },
      account: {
        rate_limits: [
          { limit_id: "standard", primary_limit: { used_percent: 105, window_minutes: 60, resets_at: null } },
          { limit_name: "fast", secondary_limit: { used_percent: 0, window_minutes: null } },
        ],
      },
    },
    {},
    NOW,
  );
  assert.equal(data.model, "fallback");
  assert.equal(data.contextPercent, undefined);
  assert.equal(renderWidget("cost", { raw: true }, {}, { data }), "3.50 credits");
  assert.equal(renderWidget("rate-limit", { raw: true }, {}, { data }), "standard 1h 105% · fast secondary 0%");
});

function rpc(config, requests) {
  const home = tempDir();
  const file = path.join(home, "config.json");
  fs.writeFileSync(file, JSON.stringify(config));
  const r = spawnSync(process.execPath, [path.join(ROOT, "adapters/codex/server.mjs")], {
    env: { HOME: home, AGENT_STATUSLINE_CONFIG: file },
    input:
      requests
        .map((req, id) => (typeof req === "string" ? req : JSON.stringify({ jsonrpc: "2.0", id, ...req })))
        .join("\n") + "\n",
    encoding: "utf8",
    timeout: 5000,
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

const uri = "ui://agent-statusline/footer";
const read = (state) => ({
  method: "resources/read",
  params: { uri, _meta: { "com.openai/codex-statusline-state": state } },
});
const tree = (reply) => JSON.parse(reply.result.contents[0].text);

test("Codex MCP discovery, live reads for different threads, styled rows and flexible gaps", () => {
  const config = {
    minimalist: true,
    lines: [
      [
        { type: "model", options: { bold: true, fg: "ansi256:33", bg: "black" } },
        { type: "flex-separator" },
        { type: "session-name" },
      ],
      [{ type: "context" }],
    ],
  };
  const [init, tools, resources, first, second, empty] = rpc(config, [
    { method: "initialize" },
    { method: "notifications/initialized", id: undefined },
    { method: "tools/list" },
    { method: "resources/list" },
    read(sampleCodexInput()),
    read({ thread: { name: "second", model: { display_name: "other" } } }),
    read(),
  ]);
  assert.deepEqual(init.result.capabilities, { tools: {}, resources: {} });
  assert.deepEqual(tools.result.tools[0]._meta["openai/ui"].entrypoints, [{ type: "statusline", resourceUri: uri }]);
  assert.equal(resources.result.resources[0].uri, uri);
  assert.equal(first.result.contents[0].mimeType, "application/json");
  assert.equal(tree(first).type, "col");
  const [row, context] = tree(first).children;
  assert.equal(row.children[0].props.background, "#000000");
  assert.equal(row.children[0].children[0].props.weight, "bold");
  assert.equal(row.children[1].type, "spacer");
  assert.match(JSON.stringify(row), /sample thread/);
  assert.match(JSON.stringify(context), /22.5%/);
  assert.match(second.result.contents[0].text, /second/);
  assert.doesNotMatch(second.result.contents[0].text, /sample thread|22.5%|\u001b/);
  assert.equal(tree(empty), null);
});

test("Codex MCP survives malformed input and clears disabled footers", () => {
  const [bad, method, params, disabled] = rpc({ enabled: false }, [
    "bad",
    { method: "missing" },
    { method: "resources/read", params: { uri: "other" } },
    read(sampleCodexInput()),
  ]);
  assert.deepEqual(
    [bad, method, params].map((r) => r.error.code),
    [-32700, -32601, -32602],
  );
  assert.equal(tree(disabled), null);
});
