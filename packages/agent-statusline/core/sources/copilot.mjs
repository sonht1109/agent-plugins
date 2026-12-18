// Change the GitHub Copilot CLI statusline input into the data that widgets read.
// Copilot sends JSON in a shape close to Claude Code. The differences:
// - `model.display_name` is "<id> (<multiplier>) · <effort> · <context>", so the model is `model.id`
//   and the effort is read from the display name.
// - The context is `current_context_tokens`. `total_input_tokens` counts all calls of the session.
// - There is no cost in USD. Copilot counts AI credits in `ai_used`.
import { buildData, cacheHitPercent } from "../data.mjs";

const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const str = (value) => (typeof value === "string" && value ? value : undefined);
const positive = (value) => (num(value) > 0 ? value : undefined);

const EFFORTS = new Set(["none", "minimal", "low", "medium", "high", "xhigh", "max"]);

/** The effort level in a display name such as "claude-opus-5.5 (15x) · high · 1M context". */
export function effortOf(displayName) {
  if (typeof displayName !== "string") return undefined;
  return displayName
    .split("·")
    .slice(1)
    .map((part) => part.trim().toLowerCase())
    .find((part) => EFFORTS.has(part));
}

/** The AI credits used in the session. Copilot sends nano credits and a formatted text. */
function aiCreditsOf(aiUsed) {
  const nano = num(aiUsed?.total_nano_aiu);
  if (nano !== undefined) return nano / 1e9;
  const text = Number.parseFloat(aiUsed?.formatted);
  return Number.isFinite(text) ? text : undefined;
}

export function buildCopilotData(input, env = process.env, now = Date.now()) {
  const data = buildData(input, env, now);
  const cw = input.context_window ?? {};
  const usage = cw.current_usage ?? null;

  // Before the first response the context is 0. Show "?" then, as in Claude Code.
  const contextTokens = positive(cw.current_context_tokens) ?? positive(cw.last_call_input_tokens);
  const contextMaxTokens = positive(cw.context_window_size) ?? positive(cw.displayed_context_limit);
  let contextPercent;
  if (contextTokens !== undefined) {
    contextPercent = contextMaxTokens
      ? Math.min(100, Math.max(0, (contextTokens / contextMaxTokens) * 100))
      : (num(cw.current_context_used_percentage) ?? num(cw.used_percentage));
  }

  // Copilot sends both session cache totals and last-call current_usage. Its input_tokens include cached tokens.
  const totalInput = num(cw.total_input_tokens) ?? 0;
  const totalOutput = num(cw.total_output_tokens) ?? 0;
  const hasSessionCache =
    num(cw.total_cache_read_tokens) !== undefined || num(cw.total_cache_write_tokens) !== undefined;
  const sessionCacheRead = num(cw.total_cache_read_tokens) ?? 0;
  const sessionCacheWrite = num(cw.total_cache_write_tokens) ?? 0;
  const sessionFresh = Math.max(0, totalInput - sessionCacheRead - sessionCacheWrite);

  const turnCacheRead = num(usage?.cache_read_input_tokens) ?? 0;
  const turnCacheWrite = num(usage?.cache_creation_input_tokens) ?? 0;
  const turnInput = num(usage?.input_tokens) ?? 0;
  const turnFresh = Math.max(0, turnInput - turnCacheRead - turnCacheWrite);

  const cacheRead = hasSessionCache ? sessionCacheRead : turnCacheRead;
  const cacheWrite = hasSessionCache ? sessionCacheWrite : turnCacheWrite;
  const freshInput = hasSessionCache ? sessionFresh : turnFresh;

  return {
    ...data,
    model: str(input.model?.id) ?? data.model,
    provider: "copilot",
    thinkingLevel: effortOf(input.model?.display_name) ?? str(input.model?.effort) ?? data.thinkingLevel,
    contextTokens,
    contextMaxTokens,
    contextPercent,
    tokens: {
      input: totalInput,
      output: totalOutput,
      freshInput,
      cacheRead,
      cacheWrite,
    },
    cacheHit: {
      session: hasSessionCache ? cacheHitPercent(sessionFresh, sessionCacheRead, sessionCacheWrite) : undefined,
      turn: usage ? cacheHitPercent(turnFresh, turnCacheRead, turnCacheWrite) : undefined,
    },
    costUsd: undefined,
    aiCredits: aiCreditsOf(input.ai_used) ?? 0,
    creditUnit: "AIC",
    usingSubscription: false,
    rateLimits: undefined,
    pr: undefined,
    worktree: undefined,
  };
}
