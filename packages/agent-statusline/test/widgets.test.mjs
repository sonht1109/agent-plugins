import assert from "node:assert/strict";
import { test } from "node:test";
import { formatTime } from "../core/format.mjs";
import { NO_DATA_TYPES } from "../core/widgets/core.mjs";
import { fixture, NOW, renderWidget } from "./helpers.mjs";

const full = fixture("full");
const minimal = fixture("minimal");
const extras = fixture("extras");
const RAW = { raw: true };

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
  ["cost compact", "cost", { ...RAW, costFormatStyle: "compact" }, full, "$0.432"],
  ["cost with subscription", "cost", { ...RAW, showSubscription: true }, extras, "$2.50 (sub)"],
  ["cache-hit-rate", "cache-hit-rate", RAW, full, "88.5%"],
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
  ["git-branch brackets", "git-branch", { ...RAW, gitBranchDisplayStyle: "round-brackets" }, full, "(main)", { git: GIT }],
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
  ["rate-limit-5h", "rate-limit-5h", RAW, extras, "5h 42% (2h)"],
  ["rate-limit-7d", "rate-limit-7d", RAW, extras, "7d 91% (3d)"],
  ["rate-limit without reset", "rate-limit-5h", { ...RAW, showReset: false }, extras, "5h 42%"],
  ["rate-limit missing is hidden", "rate-limit-5h", RAW, full, ""],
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
  ...NO_DATA_TYPES.map((type) => [`${type} shows nothing`, type, {}, full, ""]),
];

for (const [name, type, options, input, expected, extra] of CASES) {
  test(`widget: ${name}`, () => {
    assert.equal(renderWidget(type, options, input, extra), expected);
  });
}

test("widget: conditional colors use the danger color", () => {
  const options = { raw: true, contextConditionalColors: true };
  for (const type of ["context", "rate-limit-7d"]) {
    const out = renderWidget(type, options, extras, { colorLevel: "ansi16" });
    assert.ok(out.startsWith("\x1b[31m"), `${type}: ${JSON.stringify(out)}`);
  }
  const below = renderWidget("rate-limit-5h", options, extras, { colorLevel: "ansi16" });
  assert.ok(below.startsWith("\x1b[33m"), `default fg is yellow: ${JSON.stringify(below)}`);
});
