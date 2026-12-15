import assert from "node:assert/strict";
import { test } from "node:test";
import { formatTime } from "../core/format.mjs";
import { fixture, NOW, renderWidget } from "./helpers.mjs";

const full = fixture("full");
const minimal = fixture("minimal");
const extras = fixture("extras");
const RAW = { raw: true };

// Data that only pi and OpenCode give.
const SESSION = {
  data: {
    metrics: {
      userMessages: 3,
      assistantMessages: 5,
      toolResults: 4,
      compactions: 1,
      inputTokens: 6000,
      outputTokens: 1200,
      totalTokens: 9000,
      firstMs: NOW - 120_000,
      lastMs: NOW,
    },
    costBreakdown: [
      { provider: "anthropic", model: "opus", cost: 0.5 },
      { provider: "deepseek", model: "flash", cost: 0.01 },
      { provider: "anthropic", model: "haiku", cost: 0.25 },
      { provider: "openai", model: "gpt", cost: 0.002 },
      { provider: "google", model: "gemini", cost: 0 },
    ],
    activeToolCount: 7,
    textVerbosity: "low",
    eventValues: new Map([["event_1", "build ok"]]),
    extensionStatuses: new Map([["lint", "✓ lint clean"]]),
    runtime: { name: "python", version: "v3.12.4", icon: "\u{e73c}", color: "pi:warning" },
  },
};

const COPILOT_QUOTA = {
  data: {
    copilotQuota: {
      unlimited: false,
      usedPercent: 7.1,
      percentRemaining: 92.9,
      used: 999,
      remaining: 12085,
      entitlement: 13000,
      overage: 0,
      tokenBased: true,
      resetsAt: NOW + 17 * 86_400_000,
    },
  },
};

const GIT = {
  branch: "main",
  sha: "1f27839",
  root: "app",
  staged: 1,
  unstaged: 2,
  untracked: 3,
  insertions: 10,
  deletions: 4,
  ahead: 1,
  behind: 0,
  remote: "https://example.com/demo/app.git",
  isRepo: true,
};

// [name, type, options, input, expected, extra]
const CASES = [
  ["model", "model", RAW, full, "Opus 5.5"],
  ["model with provider", "model", { ...RAW, showProvider: true }, full, "anthropic/Opus 5.5"],
  ["provider", "provider", RAW, full, "anthropic"],
  ["provider from env", "provider", RAW, full, "bedrock", { env: { CLAUDE_CODE_USE_BEDROCK: "1" } }],
  ["model-provider", "model-provider", RAW, full, "anthropic/Opus 5.5"],
  ["thinking-level", "thinking-level", RAW, full, "high"],
  ["thinking-level text fallback", "thinking-level", { ...RAW, text: "none" }, minimal, "none"],
  ["context-window", "context-window", RAW, full, "200k"],
  ["cwd default", "cwd", RAW, full, "…/demo/app"],
  ["cwd full-home", "cwd", { ...RAW, cwdDisplayStyle: "full-home" }, full, "/work/demo/app"],
  ["cwd fish", "cwd", { ...RAW, cwdDisplayStyle: "fish", segments: 1 }, full, "/w/d/app"],
  ["cwd-basename", "cwd-basename", RAW, full, "app"],
  ["session-name", "session-name", RAW, full, "fix login bug"],
  ["session-name missing is hidden", "session-name", RAW, minimal, ""],
  ["session-id", "session-id", RAW, full, "11111111-2222-4333-8444-555555555555"],
  ["total-time", "total-time", RAW, full, "1h 5m"],
  ["elapsed", "elapsed", RAW, full, "1h 5m"],
  ["session-start", "session-start", RAW, full, formatTime(NOW - 3900000)],
  ["last-activity", "last-activity", RAW, full, formatTime(NOW)],
  ["context", "context", RAW, full, "22.6%"],
  ["context before first response", "context", RAW, minimal, "?"],
  ["context-remaining", "context-remaining", RAW, full, "77.4%"],
  ["context-length", "context-length", RAW, full, "45.2k"],
  ["context-length compact", "context-length", { ...RAW, tokenFormatStyle: "compact" }, full, "45k"],
  ["context-bar", "context-bar", RAW, full, `[${"█".repeat(7)}${"░".repeat(25)}] 45.2k/200k (23%)`],
  ["context-bar short-only", "context-bar", { ...RAW, contextBarMode: "short-only" }, full, `▓▓${"░".repeat(8)}`],
  ["cost", "cost", RAW, full, "$0.4321"],
  ["cost zero", "cost", RAW, minimal, "$0.0000"],
  ["cost hidden when missing", "cost", RAW, full, "", { data: { costUsd: undefined } }],
  ["cost compact", "cost", { ...RAW, costFormatStyle: "compact" }, full, "$0.432"],
  ["cost with subscription", "cost", { ...RAW, showSubscription: true }, extras, "$2.50 (sub)"],
  ["cache-hit-rate", "cache-hit-rate", RAW, full, "88.5%"],
  [
    "cache-hit-rate session from prompt_cache",
    "cache-hit-rate",
    { ...RAW, cacheHitSource: "session" },
    { ...full, prompt_cache: { hit_ratio: 0.95 } },
    "95.0%",
  ],
  [
    "cache-hit-rate turn ignores prompt_cache",
    "cache-hit-rate",
    { ...RAW, cacheHitSource: "turn" },
    { ...full, prompt_cache: { hit_ratio: 0.95 } },
    "88.5%",
  ],
  ["cache-hit-rate compact", "cache-hit-rate", { ...RAW, style: "compact" }, full, "88%"],
  ["cache-hit-rate zero hidden", "cache-hit-rate", { ...RAW, hideWhenZero: true }, minimal, ""],
  ["cache-read", "cache-read", RAW, full, "40k"],
  ["cache-write", "cache-write", RAW, full, "5k"],
  ["input-tokens", "input-tokens", RAW, full, "45.2k"],
  ["input-tokens zero", "input-tokens", RAW, minimal, "0"],
  ["input-tokens zero hidden", "input-tokens", { ...RAW, hideWhenZero: true }, minimal, ""],
  ["output-tokens", "output-tokens", RAW, full, "1.2k"],
  ["total-tokens", "total-tokens", RAW, full, "46.4k"],
  ["tokens", "tokens", RAW, full, "↑45.2k ↓1.2k"],
  ["custom-text", "custom-text", { text: "hi" }, full, "hi"],
  ["separator custom", "separator", { separator: "custom", text: "//" }, full, "//"],
  ["separator powerline-right", "separator", { separator: "powerline-right" }, full, "\u{e0b0}"],
  ["git-branch", "git-branch", RAW, full, "main", { git: GIT }],
  [
    "git-branch brackets",
    "git-branch",
    { ...RAW, gitBranchDisplayStyle: "round-brackets" },
    full,
    "(main)",
    { git: GIT },
  ],
  [
    "git-branch custom",
    "git-branch",
    { ...RAW, gitBranchDisplayStyle: "custom", surroundLeft: "<", surroundRight: ">" },
    full,
    "<main>",
    { git: GIT },
  ],
  ["git-sha", "git-sha", RAW, full, "1f27839", { git: GIT }],
  ["git-ahead-behind", "git-ahead-behind", RAW, full, "↑1 ↓0", { git: GIT }],
  ["git-clean dirty", "git-clean", RAW, full, "dirty", { git: GIT }],
  ["git-status", "git-status", RAW, full, "+1 ±2 ?3", { git: GIT }],
  ["git-staged", "git-staged", RAW, full, "1", { git: GIT }],
  ["git-unstaged", "git-unstaged", RAW, full, "2", { git: GIT }],
  ["git-untracked", "git-untracked", RAW, full, "3", { git: GIT }],
  ["git-insertions", "git-insertions", RAW, full, "10", { git: GIT }],
  ["git-deletions", "git-deletions", RAW, full, "4", { git: GIT }],
  ["git-diff", "git-diff", RAW, full, "+10/-4", { git: GIT }],
  ["git-diff compact", "git-diff", { ...RAW, gitDiffMode: "compact" }, full, "(+10,-4)", { git: GIT }],
  ["git-root", "git-root", RAW, full, "app", { git: GIT }],
  ["git-remote", "git-remote", RAW, full, "https://example.com/demo/app.git", { git: GIT }],
  ["git widget hidden after a git timeout", "git-branch", RAW, full, "", { git: { ...GIT, hidden: true } }],
  ["rate-limit default (claude)", "rate-limit", RAW, extras, "5h 42% (2h) · 7d 91% (3d)"],
  [
    "rate-limit remaining (claude)",
    "rate-limit",
    { ...RAW, style: "remaining" },
    extras,
    "5h 58% left (2h) · 7d 9% left (3d)",
  ],
  ["rate-limit without reset (claude)", "rate-limit", { ...RAW, showReset: false }, extras, "5h 42% · 7d 91%"],
  ["rate-limit missing is hidden", "rate-limit", RAW, full, ""],
  ["rate-limit default (copilot)", "rate-limit", RAW, full, "999/13k 7.1% (17d)", COPILOT_QUOTA],
  ["rate-limit compact (copilot)", "rate-limit", { ...RAW, style: "compact" }, full, "quota 7.1% (17d)", COPILOT_QUOTA],
  [
    "rate-limit remaining (copilot)",
    "rate-limit",
    { ...RAW, style: "remaining" },
    full,
    "12.1k/13k left (17d)",
    COPILOT_QUOTA,
  ],
  [
    "rate-limit overage (copilot)",
    "rate-limit",
    RAW,
    full,
    "13.2k/13k +200 (17d)",
    {
      data: {
        copilotQuota: { ...COPILOT_QUOTA.data.copilotQuota, usedPercent: 100, used: 13200, remaining: 0, overage: 200 },
      },
    },
  ],
  ["rate-limit unlimited", "rate-limit", RAW, full, "unlimited", { data: { copilotQuota: { unlimited: true } } }],
  [
    "rate-limit remaining amount",
    "rate-limit",
    RAW,
    full,
    "credits 120 left (2h)",
    { data: { rateLimits: [{ id: "credits", label: "credits", remainingAmount: 120, resetsAt: NOW + 7200_000 }] } },
  ],
  ["rate-limit-5h", "rate-limit-5h", RAW, extras, "5h 42% (2h)"],
  ["rate-limit-7d", "rate-limit-7d", RAW, extras, "7d 91% (3d)"],
  ["rate-limit-5h without reset", "rate-limit-5h", { ...RAW, showReset: false }, extras, "5h 42%"],
  ["rate-limit-5h missing is hidden", "rate-limit-5h", RAW, full, ""],
  ["pr", "pr", RAW, extras, "#1234 pending"],
  ["pr without state", "pr", { ...RAW, showState: false }, extras, "#1234"],
  ["pr missing is hidden", "pr", RAW, full, ""],
  ["worktree", "worktree", RAW, extras, "my-feature"],
  ["vim-mode", "vim-mode", RAW, extras, "NORMAL"],
  ["output-style", "output-style", RAW, full, "default"],
  ["agent-name", "agent-name", RAW, extras, "code-reviewer"],
  ["claude-version", "claude-version", RAW, full, "2.1.340"],
  ["lines-changed", "lines-changed", RAW, full, "+12 -3"],
  ["lines-changed zero is hidden", "lines-changed", RAW, extras, ""],
  ["nerd icon", "model", {}, full, "\u{f06a9} Opus 5.5"],
  ["custom icon", "model", { icon: "M:" }, full, "M:Opus 5.5"],
  ["minimalist hides the icon", "model", {}, full, "Opus 5.5", { minimalist: true }],
  ["messages", "messages", RAW, full, "3u/5a/4t", SESSION],
  ["messages long labels", "messages", { ...RAW, labelStyle: "long" }, full, "3 user · 5 asst · 4 tool", SESSION],
  ["messages hidden in Claude Code", "messages", RAW, full, ""],
  ["user-messages", "user-messages", RAW, full, "3", SESSION],
  ["assistant-messages", "assistant-messages", RAW, full, "5", SESSION],
  ["total-messages", "total-messages", RAW, full, "12", SESSION],
  ["tool-results", "tool-results", RAW, full, "4", SESSION],
  ["compactions", "compactions", RAW, full, "1", SESSION],
  ["input-speed", "input-speed", RAW, full, "3k/min", SESSION],
  ["output-speed", "output-speed", RAW, full, "600/min", SESSION],
  ["total-speed compact", "total-speed", { ...RAW, tokenFormatStyle: "compact" }, full, "4.5k/min", SESSION],
  [
    "input-speed zero hidden",
    "input-speed",
    { ...RAW, hideWhenZero: true },
    full,
    "",
    { data: { metrics: { ...SESSION.data.metrics, inputTokens: 0 } } },
  ],
  [
    "total-time hidden when duration missing",
    "total-time",
    RAW,
    full,
    "",
    { data: { durationMs: undefined } },
  ],
  [
    "last-activity uses lastActivityMs",
    "last-activity",
    RAW,
    full,
    formatTime(NOW - 30_000),
    { data: { lastActivityMs: NOW - 30_000 } },
  ],
  ["active-tools", "active-tools", RAW, full, "7", SESSION],
  ["text-verbosity", "text-verbosity", RAW, full, "low", SESSION],
  ["event", "event", { ...RAW, widgetId: "event_1" }, full, "build ok", SESSION],
  [
    "external-status trim",
    "external-status",
    { ...RAW, externalStatusKey: "lint", trimValue: 2 },
    full,
    "lint clean",
    SESSION,
  ],
  ["runtime compact", "runtime", RAW, full, "v3.12", SESSION],
  ["runtime default style", "runtime", { ...RAW, style: "default" }, full, "python v3.12.4", SESSION],
  ["runtime icon", "runtime", {}, full, "\u{e73c} v3.12", SESSION],
  ["cost-by-provider", "cost-by-provider", RAW, full, "anthropic $0.7500 · deepseek $0.0100 · openai $0.0020", SESSION],
  [
    "cost-by-provider other",
    "cost-by-provider",
    { ...RAW, maxItems: 1 },
    full,
    "anthropic $0.7500 · other $0.0120",
    SESSION,
  ],
  [
    "cost-by-provider model",
    "cost-by-provider",
    { ...RAW, groupBy: "model", maxItems: 2 },
    full,
    "opus $0.5000 · haiku $0.2500 · other $0.0120",
    SESSION,
  ],
  [
    "cost-by-provider provider-model",
    "cost-by-provider",
    { ...RAW, groupBy: "provider-model", maxItems: 1, costFormatStyle: "compact" },
    full,
    "anthropic/opus $0.500 · other $0.262",
    SESSION,
  ],
  ["copilot-quota default", "copilot-quota", RAW, full, "999/13k 7.1% (17d)", COPILOT_QUOTA],
  ["copilot-quota compact", "copilot-quota", { ...RAW, style: "compact" }, full, "quota 7.1% (17d)", COPILOT_QUOTA],
  [
    "copilot-quota remaining",
    "copilot-quota",
    { ...RAW, style: "remaining" },
    full,
    "12.1k/13k left (17d)",
    COPILOT_QUOTA,
  ],
  ["copilot-quota without reset", "copilot-quota", { ...RAW, showReset: false }, full, "999/13k 7.1%", COPILOT_QUOTA],
  [
    "copilot-quota overage",
    "copilot-quota",
    RAW,
    full,
    "13.2k/13k +200 (17d)",
    {
      data: {
        copilotQuota: { ...COPILOT_QUOTA.data.copilotQuota, usedPercent: 100, used: 13200, remaining: 0, overage: 200 },
      },
    },
  ],
  ["copilot-quota unlimited", "copilot-quota", RAW, full, "unlimited", { data: { copilotQuota: { unlimited: true } } }],
  ["copilot-quota missing is hidden", "copilot-quota", RAW, full, ""],
];

for (const [name, type, options, input, expected, extra] of CASES) {
  test(`widget: ${name}`, () => {
    assert.equal(renderWidget(type, options, input, extra), expected);
  });
}

test("widget: conditional colors use the danger color", () => {
  const options = { raw: true, contextConditionalColors: true };
  for (const type of ["context", "rate-limit", "rate-limit-7d"]) {
    const out = renderWidget(type, options, extras, { colorLevel: "ansi16" });
    assert.ok(out.startsWith("\x1b[31m"), `${type}: ${JSON.stringify(out)}`);
  }
  const below = renderWidget("rate-limit-5h", options, extras, { colorLevel: "ansi16" });
  assert.ok(below.startsWith("\x1b[33m"), `default fg is yellow: ${JSON.stringify(below)}`);
  const copilotDanger = renderWidget("copilot-quota", options, full, {
    colorLevel: "ansi16",
    data: { copilotQuota: { ...COPILOT_QUOTA.data.copilotQuota, usedPercent: 95 } },
  });
  assert.ok(copilotDanger.startsWith("\x1b[31m"), `copilot-quota danger: ${JSON.stringify(copilotDanger)}`);
});
