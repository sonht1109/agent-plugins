import assert from "node:assert/strict";
import * as fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { ansiSegments } from "../core/ansi.mjs";
import { stripAnsi } from "../core/colors.mjs";
import { buildAgyData } from "../core/sources/agy.mjs";
import { buildCopilotData, effortOf } from "../core/sources/copilot.mjs";
import { buildOpencodeData, readOpencodeStatus } from "../core/sources/opencode.mjs";
import { buildPiData } from "../core/sources/pi.mjs";
import { statusline } from "../core/statusline.mjs";
import { fixture, NOW, tempDir } from "./helpers.mjs";

const agy = fixture("agy");

test("agy: the input maps to model, effort, title, cost, and context", () => {
  const d = buildAgyData(agy, {}, NOW);
  assert.equal(d.model, "Gemini 3 Pro (High)");
  assert.equal(d.provider, "antigravity");
  assert.equal(d.thinkingLevel, "high");
  assert.equal(d.sessionId, "c0ffee00-1111-4222-8333-444444444444");
  assert.equal(d.sessionName, "fix login bug");
  assert.equal(d.costUsd, 0.125);
  assert.equal(d.contextTokens, 45200);
  assert.equal(d.contextMaxTokens, 1000000);
  assert.equal(d.rateLimits, undefined);
  assert.equal(buildAgyData({ ...agy, cost: { total_cost_usd: 2 } }, {}, NOW).costUsd, 2);
});

test("agy: statusline uses terminal_width for a flex-separator", async () => {
  const file = path.join(tempDir(), "config.json");
  const line = [
    { type: "model", options: { raw: true } },
    { type: "flex-separator" },
    { type: "cost", options: { raw: true } },
  ];
  fs.writeFileSync(file, JSON.stringify({ separator: "space", lines: [line] }));
  const env = { AGENT_STATUSLINE_CONFIG: file, NO_COLOR: "1" };
  const out = await statusline(JSON.stringify(agy), { env, now: NOW, source: "agy" });
  assert.equal(stripAnsi(out).length, 60);
  assert.match(out, /^Gemini 3 Pro \(High\) +\$0\.1250$/);
});

test("agy: quota buckets normalize by active model group and render in rate-limit and legacy widgets", async () => {
  const withQuota = {
    ...agy,
    quota: {
      "gemini-weekly": { remaining_fraction: 0.93, reset_time: new Date(NOW + 6 * 86_400_000).toISOString() },
      "gemini-5h": { remaining_fraction: 0.8, reset_in_seconds: 1260 },
      "3p-weekly": { remaining_fraction: 0.44, reset_in_seconds: 5 * 86_400 },
      "3p-5h": { remaining_fraction: 1, reset_in_seconds: 0 },
      "gemini-disabled": { remaining_fraction: 0.1, disabled: true },
    },
  };
  const geminiData = buildAgyData(withQuota, {}, NOW);
  assert.deepEqual(
    geminiData.rateLimits.map((w) => [w.id, w.label, Math.round(w.usedPercent), Math.round(w.remainingPercent)]),
    [
      ["5h", "5h", 20, 80],
      ["7d", "7d", 7, 93],
    ],
  );
  assert.equal(geminiData.rateLimits[0].resetsAt, NOW + 1260_000);
  assert.equal(geminiData.rateLimits[1].resetsAt, NOW + 6 * 86_400_000);

  const claudeModelData = buildAgyData(
    { ...withQuota, model: { id: "Claude Opus 5.5", display_name: "Claude Opus 5.5" } },
    {},
    NOW,
  );
  assert.deepEqual(
    claudeModelData.rateLimits.map((w) => [w.id, Math.round(w.usedPercent), w.resetsAt !== undefined]),
    [
      ["5h", 0, false],
      ["7d", 56, true],
    ],
  );

  // Unknown model keeps all enabled buckets with full bucket IDs when short labels collide.
  const unknownModelData = buildAgyData({ ...withQuota, model: { id: "custom-model" } }, {}, NOW);
  assert.deepEqual(
    unknownModelData.rateLimits.map((w) => w.label),
    ["gemini-5h", "3p-5h", "gemini-weekly", "3p-weekly"],
  );

  // End-to-end render with unified rate-limit and legacy rate-limit-5h.
  const file = path.join(tempDir(), "config.json");
  const env = { AGENT_STATUSLINE_CONFIG: file, NO_COLOR: "1" };
  const writeLine = (widget) => fs.writeFileSync(file, JSON.stringify({ separator: "space", lines: [[widget]] }));

  writeLine({ type: "rate-limit", options: { raw: true } });
  assert.equal(
    await statusline(JSON.stringify(withQuota), { env, now: NOW, source: "agy" }),
    "5h 20% (21m) · 7d 7% (6d)",
  );

  writeLine({ type: "rate-limit", options: { raw: true, style: "remaining" } });
  assert.equal(
    await statusline(JSON.stringify(withQuota), { env, now: NOW, source: "agy" }),
    "5h 80% left (21m) · 7d 93% left (6d)",
  );

  writeLine({ type: "rate-limit-5h", options: { raw: true } });
  assert.equal(await statusline(JSON.stringify(withQuota), { env, now: NOW, source: "agy" }), "5h 20% (21m)");
});

const copilot = fixture("copilot");

test("copilot: the input maps to model, effort, context, tokens, and AI credits", () => {
  const d = buildCopilotData(copilot, {}, NOW);
  assert.equal(d.model, "claude-opus-5.5");
  assert.equal(d.provider, "copilot");
  assert.equal(d.thinkingLevel, "high");
  assert.equal(d.sessionId, "5e551011-aaaa-4bbb-8ccc-dddddddddddd");
  assert.equal(d.sessionName, "fix login bug");
  assert.equal(d.cwd, "/work/demo/app");
  assert.equal(d.contextTokens, 45200);
  assert.equal(d.contextMaxTokens, 1000000);
  assert.equal(d.contextPercent, 4.52);
  assert.deepEqual(d.tokens, { input: 34488, output: 4, freshInput: 4, cacheRead: 22487, cacheWrite: 11997 });
  assert.equal(d.costUsd, undefined);
  assert.equal(d.aiCredits, 6.45784);
  assert.equal(d.durationMs, 7963);
  assert.equal(d.linesAdded, 12);
  assert.equal(d.linesRemoved, 3);
  assert.equal(d.version, "1.0.125");
  assert.equal(d.rateLimits, undefined);
});

test("copilot: before the first response the context is unknown and the window comes from the limit", () => {
  const start = {
    ...copilot,
    model: { id: "gpt-6", display_name: "gpt-6 (1x)" },
    context_window: {
      total_input_tokens: 0,
      current_context_tokens: 0,
      context_window_size: null,
      displayed_context_limit: 200000,
    },
    ai_used: { formatted: "0" },
  };
  const d = buildCopilotData(start, {}, NOW);
  assert.equal(d.contextTokens, undefined);
  assert.equal(d.contextPercent, undefined);
  assert.equal(d.contextMaxTokens, 200000);
  assert.equal(d.thinkingLevel, undefined);
  assert.equal(d.aiCredits, 0);
});

test("copilot: the effort is read from the display name", () => {
  assert.equal(effortOf("claude-opus-5.5 · xhigh · 1M context"), "xhigh");
  assert.equal(effortOf("gpt-6 (1x) · Medium"), "medium");
  assert.equal(effortOf("high"), undefined);
  assert.equal(effortOf(undefined), undefined);
});

test("copilot: statusline shows the AI credits in the cost widget", async () => {
  const file = path.join(tempDir(), "config.json");
  const line = [
    { type: "model-provider", options: { raw: true } },
    { type: "thinking-level", options: { raw: true } },
    { type: "context", options: { raw: true } },
    { type: "cost", options: { raw: true } },
  ];
  fs.writeFileSync(file, JSON.stringify({ separator: "space", lines: [line] }));
  const env = { AGENT_STATUSLINE_CONFIG: file, NO_COLOR: "1" };
  const out = await statusline(JSON.stringify(copilot), { env, now: NOW, source: "copilot" });
  assert.equal(out, "copilot/claude-opus-5.5 high 4.5% 6.46 AIC");
});

test("copilot: statusline shows copilot-quota only in copilot source", async () => {
  const file = path.join(tempDir(), "config.json");
  const line = [
    { type: "cost", options: { raw: true } },
    { type: "copilot-quota", options: { raw: true } },
  ];
  fs.writeFileSync(file, JSON.stringify({ separator: "space", lines: [line] }));
  const env = { AGENT_STATUSLINE_CONFIG: file, NO_COLOR: "1" };
  let calls = 0;
  const getCopilotQuota = () => {
    calls += 1;
    return {
      unlimited: false,
      usedPercent: 7.1,
      percentRemaining: 92.9,
      used: 999,
      remaining: 12085,
      entitlement: 13000,
      overage: 0,
      tokenBased: true,
      resetsAt: NOW + 17 * 86_400_000,
    };
  };
  const copilotOut = await statusline(JSON.stringify(copilot), { env, now: NOW, source: "copilot", getCopilotQuota });
  assert.equal(copilotOut, "6.46 AIC 999/13k 7.1% (17d)");
  assert.equal(calls, 1);

  const claudeOut = await statusline(JSON.stringify(fixture("full")), {
    env,
    now: NOW,
    source: "claude",
    getCopilotQuota,
  });
  assert.equal(claudeOut, "$0.4321");
  assert.equal(calls, 1);
});

test("rate-limit: one widget adapts across claude, agy, and copilot without extra fetches", async () => {
  const file = path.join(tempDir(), "config.json");
  const cfg = { separator: "space", lines: [[{ type: "rate-limit", options: { raw: true } }]] };
  fs.writeFileSync(file, JSON.stringify(cfg));
  const env = { AGENT_STATUSLINE_CONFIG: file, NO_COLOR: "1" };
  let copilotCalls = 0;
  const getCopilotQuota = () => {
    copilotCalls += 1;
    return {
      unlimited: false,
      usedPercent: 7.1,
      percentRemaining: 92.9,
      used: 999,
      remaining: 12085,
      entitlement: 13000,
      overage: 0,
      tokenBased: true,
      resetsAt: NOW + 17 * 86_400_000,
    };
  };

  const claudeOut = await statusline(JSON.stringify(fixture("extras")), {
    env,
    now: NOW,
    source: "claude",
    getCopilotQuota,
  });
  assert.equal(claudeOut, "5h 42% (2h) · 7d 91% (3d)");
  assert.equal(copilotCalls, 0);

  const agyWithQuota = {
    ...agy,
    quota: { "gemini-5h": { remaining_fraction: 0.75, reset_in_seconds: 3600 } },
  };
  const agyOut = await statusline(JSON.stringify(agyWithQuota), { env, now: NOW, source: "agy", getCopilotQuota });
  assert.equal(agyOut, "5h 25% (1h)");
  assert.equal(copilotCalls, 0);

  const copilotOut = await statusline(JSON.stringify(copilot), { env, now: NOW, source: "copilot", getCopilotQuota });
  assert.equal(copilotOut, "999/13k 7.1% (17d)");
  assert.equal(copilotCalls, 1);
});

function piContext({ reasoning = true, usage = { tokens: 50000, contextWindow: 200000 } } = {}) {
  const assistant = (input, output, cacheRead, cost, timestamp, provider = "deepseek") => ({
    message: {
      role: "assistant",
      provider,
      model: `${provider}-model`,
      timestamp,
      usage: { input, output, cacheRead, cacheWrite: 0, cost: { total: cost } },
    },
  });
  const ctx = {
    cwd: "/work/demo/app",
    model: { id: "deepseek-flash", provider: "deepseek", reasoning, api: "openai-codex-responses" },
    getContextUsage: () => usage,
    modelRegistry: { isUsingOAuth: () => true },
    sessionManager: {
      getSessionId: () => "s-1",
      getBranch: () => [
        { message: { role: "user", timestamp: NOW - 60_000 } },
        assistant(1000, 200, 3000, 0.01, NOW - 50_000),
        { message: { role: "toolResult", timestamp: NOW - 40_000 } },
        { type: "compaction", timestamp: NOW - 30_000 },
        assistant(500, 100, 4000, 0.02, NOW - 10_000, "anthropic"),
        {
          type: "usage",
          provider: "anthropic",
          model: "anthropic-model",
          usage: { cacheRead: 100, cost: { total: 0.005 } },
        },
      ],
    },
  };
  const pi = { getThinkingLevel: () => "high", getSessionName: () => "demo", getActiveTools: () => ["read", "bash"] };
  return { ctx, pi };
}

test("pi: session totals, counts, cost by provider, context, thinking level, and subscription", () => {
  const footerData = { getExtensionStatuses: () => new Map([["lint", "ok"]]) };
  const d = buildPiData({ ...piContext(), footerData, extras: { textVerbosity: "high" }, now: NOW });
  assert.equal(d.model, "deepseek-flash");
  assert.equal(d.provider, "deepseek");
  assert.equal(d.thinkingLevel, "high");
  assert.equal(d.sessionName, "demo");
  assert.deepEqual(d.tokens, { input: 1500, output: 300, freshInput: 1500, cacheRead: 7100, cacheWrite: 0 });
  assert.ok(Math.abs(d.costUsd - 0.035) < 1e-9);
  assert.deepEqual(d.metrics, {
    userMessages: 1,
    assistantMessages: 2,
    toolResults: 1,
    compactions: 1,
    inputTokens: 1500,
    outputTokens: 300,
    totalTokens: 8900,
    firstMs: NOW - 60_000,
    lastMs: NOW - 10_000,
  });
  assert.deepEqual(
    d.costBreakdown.map((c) => [c.provider, c.model, Math.round(c.cost * 1000)]),
    [
      ["deepseek", "deepseek-model", 10],
      ["anthropic", "anthropic-model", 25],
    ],
  );
  assert.equal(d.activeToolCount, 2);
  assert.equal(d.textVerbosity, "high");
  assert.equal(d.extensionStatuses.get("lint"), "ok");
  assert.equal(d.contextPercent, 25);
  assert.equal(d.durationMs, 60_000);
  assert.equal(d.usingSubscription, true);
  const plain = buildPiData({ ...piContext({ reasoning: false }), now: NOW });
  assert.equal(plain.thinkingLevel, undefined);
  assert.equal(plain.textVerbosity, "low", "the default before the first request");
});

test("pi: an API that throws hides only its value", () => {
  const { ctx, pi } = piContext();
  ctx.getContextUsage = () => {
    throw new Error("gone");
  };
  ctx.sessionManager.getBranch = () => {
    throw new Error("gone");
  };
  const d = buildPiData({ ctx, pi, now: NOW });
  assert.equal(d.contextTokens, undefined);
  assert.equal(d.costUsd, 0);
  assert.equal(d.model, "deepseek-flash");
});

function opencodeContext() {
  const tokens = (input, output) => ({ input, output, reasoning: 10, cache: { read: 1000, write: 0 } });
  const session = {
    id: "ses_1",
    title: "fix login bug",
    model: { id: "old-model", providerID: "deepseek" },
    cost: 0.5,
    tokens: tokens(3000, 300),
    time: { created: NOW - 120_000 },
    location: { directory: "/work/demo/app" },
  };
  const messages = [
    { type: "user", time: { created: NOW - 100_000 } },
    {
      type: "assistant",
      model: { id: "pro", providerID: "openai" },
      tokens: tokens(1000, 200),
      cost: 0.25,
      content: [{ type: "text" }, { type: "tool" }, { type: "tool" }],
      time: { created: NOW - 90_000, completed: NOW - 80_000 },
    },
    { type: "compaction", time: { created: NOW - 70_000 } },
    {
      type: "assistant",
      model: { id: "flash", providerID: "deepseek" },
      tokens: tokens(2000, 100),
      cost: 0.5,
      time: { created: NOW - 60_000, completed: NOW - 50_000 },
    },
    { type: "user", time: { created: NOW - 40_000 } },
  ];
  return {
    location: undefined,
    ui: { model: { current: () => ({ providerID: "deepseek", modelID: "flash", variant: "high" }) } },
    data: {
      session: {
        get: (id) => (id === "ses_1" ? session : undefined),
        cost: () => 0.75,
        message: { list: () => messages },
      },
      location: {
        default: () => ({ directory: "/home/user" }),
        model: {
          list: () => [
            { id: "flash", modelID: "flash", providerID: "deepseek", name: "Flash", limit: { context: 100000 } },
          ],
        },
      },
    },
  };
}

test("opencode: selected model, context from the last answer, session totals, counts, and cost by provider", () => {
  const d = buildOpencodeData({ ctx: opencodeContext(), sessionID: "ses_1", now: NOW });
  assert.equal(d.model, "Flash");
  assert.equal(d.provider, "deepseek");
  assert.equal(d.thinkingLevel, "high");
  assert.equal(d.cwd, "/work/demo/app");
  assert.equal(d.sessionName, "fix login bug");
  assert.equal(d.contextTokens, 3110);
  assert.equal(d.contextMaxTokens, 100000);
  assert.equal(d.contextPercent, 3.11);
  assert.deepEqual(d.tokens, { input: 3000, output: 310, freshInput: 3000, cacheRead: 1000, cacheWrite: 0 });
  assert.equal(d.costUsd, 0.75);
  assert.equal(d.durationMs, 120_000);
  assert.deepEqual(d.metrics, {
    userMessages: 2,
    assistantMessages: 2,
    toolResults: 2,
    compactions: 1,
    inputTokens: 3000,
    outputTokens: 320,
    totalTokens: 5320,
    firstMs: NOW - 100_000,
    lastMs: NOW - 40_000,
  });
  assert.deepEqual(d.costBreakdown, [
    { provider: "openai", model: "pro", cost: 0.25 },
    { provider: "deepseek", model: "flash", cost: 0.5 },
  ]);
});

test("opencode: the home screen has no session data", () => {
  const d = buildOpencodeData({ ctx: opencodeContext(), sessionID: undefined, now: NOW });
  assert.equal(d.model, "Flash");
  assert.equal(d.cwd, "/home/user");
  assert.equal(d.contextTokens, undefined);
  assert.equal(d.costUsd, undefined);
  assert.equal(d.metrics, undefined);
});

test("opencode: live status reads running, subagents, scripts, shells, and shell mode", () => {
  const base = opencodeContext();
  const sessions = {
    ses_1: base.data.session.get("ses_1"),
    sub_running: { id: "sub_running", parentID: "ses_1" },
    sub_job: { id: "sub_job", parentID: "ses_1" },
    sub_grandchild: { id: "sub_grandchild", parentID: "sub_job" },
    sub_idle: { id: "sub_idle", parentID: "ses_1" },
  };
  const statuses = { ses_1: "running", sub_running: "running", sub_job: "idle", sub_idle: "idle" };
  const ctx = {
    ...base,
    keymap: { shortcuts: (id) => (id === "session.child.first" ? ["down"] : []) },
    data: {
      ...base.data,
      session: {
        ...base.data.session,
        get: (id) => sessions[id],
        status: (id) => statuses[id] ?? "idle",
        family: () => ["ses_1", "sub_running", "sub_job", "sub_idle"],
      },
      job: {
        list: () => [
          { id: "j1", kind: "codemode", sessionID: "ses_1" },
          { id: "j2", kind: "subagent", sessionID: "sub_job", childSessionID: "sub_grandchild" },
        ],
      },
      shell: {
        listBySession: (id) => (id === "ses_1" ? [{ id: "sh1" }, { id: "sh2" }] : []),
      },
    },
  };

  const active = readOpencodeStatus({ ctx, sessionID: "ses_1", mode: "normal" });
  assert.deepEqual(active, {
    running: true,
    shellMode: false,
    scripts: 1,
    subagents: 2,
    shells: 2,
    backgroundLabel: "1 script · 2 subagents · 2 shells",
    childShortcut: "down",
    defaultChildTab: "subagents",
    visible: true,
  });

  // Idle with no background work hides the row.
  statuses.ses_1 = "idle";
  statuses.sub_running = "idle";
  ctx.data.job.list = () => [];
  ctx.data.shell.listBySession = () => [];
  const idle = readOpencodeStatus({ ctx, sessionID: "ses_1", mode: "normal" });
  assert.equal(idle.visible, false);
  assert.equal(idle.backgroundLabel, "");
  assert.equal(idle.childShortcut, undefined);
  assert.equal(idle.defaultChildTab, undefined);

  // Shell mode makes the row visible even when idle.
  const shell = readOpencodeStatus({ ctx, sessionID: "ses_1", mode: "shell" });
  assert.equal(shell.shellMode, true);
  assert.equal(shell.visible, true);

  // Home screen has no session status.
  assert.equal(readOpencodeStatus({ ctx, sessionID: undefined, mode: "normal" }).visible, false);
});

test("opencode: live status falls back to location shell list and guards missing APIs", () => {
  const ctx = {
    data: {
      session: {
        get: () => ({ id: "ses_1", location: { directory: "/work" } }),
        status: () => {
          throw new Error("gone");
        },
        family: () => {
          throw new Error("gone");
        },
      },
      job: {
        list: () => {
          throw new Error("gone");
        },
      },
      shell: {
        list: () => [{ metadata: { sessionID: "ses_1" } }, { metadata: { sessionID: "other" } }],
      },
    },
  };
  const s = readOpencodeStatus({ ctx, sessionID: "ses_1", mode: "normal" });
  assert.equal(s.running, false);
  assert.equal(s.subagents, 0);
  assert.equal(s.scripts, 0);
  assert.equal(s.shells, 1);
  assert.equal(s.backgroundLabel, "1 shell");
  assert.equal(s.defaultChildTab, "shell");
  assert.equal(s.visible, true);
});

test("ansi: segments get hex colors for each color form, and bold", () => {
  const line =
    "\x1b[34mA\x1b[39m B \x1b[38;5;196mC\x1b[39m\x1b[48;5;240m\x1b[1mD\x1b[22m\x1b[49m\x1b[38;2;1;2;3mE\x1b[0m";
  assert.deepEqual(ansiSegments(line), [
    { text: "A", fg: "#2472c8", bg: undefined, bold: false },
    { text: " B ", fg: undefined, bg: undefined, bold: false },
    { text: "C", fg: "#ff0000", bg: undefined, bold: false },
    { text: "D", fg: undefined, bg: "#585858", bold: true },
    { text: "E", fg: "#010203", bg: undefined, bold: false },
  ]);
  assert.equal(ansiSegments("\x1b[34mA", "light")[0].fg, "#0451a5");
});
