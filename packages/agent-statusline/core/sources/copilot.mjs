// Change the GitHub Copilot CLI statusline input into the data that widgets read.
// Copilot sends JSON in a shape close to Claude Code. The differences:
// - `model.display_name` is "<id> (<multiplier>) · <effort> · <context>", so the model is `model.id`
//   and the effort is read from the display name.
// - The context is `current_context_tokens`. `total_input_tokens` counts all calls of the session.
// - There is no cost in USD. Copilot counts AI credits in `ai_used`.
import { buildData } from "../data.mjs";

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

  // The usage of the last call. Its input_tokens count the cached tokens too.
  const cacheRead = num(usage?.cache_read_input_tokens) ?? num(cw.total_cache_read_tokens) ?? 0;
  const cacheWrite = num(usage?.cache_creation_input_tokens) ?? num(cw.total_cache_write_tokens) ?? 0;
  const callInput = num(usage?.input_tokens) ?? num(cw.total_input_tokens) ?? 0;

  return {
    ...data,
    model: str(input.model?.id) ?? data.model,
    provider: "copilot",
    thinkingLevel: effortOf(input.model?.display_name),
    contextTokens,
    contextMaxTokens,
    contextPercent,
    tokens: {
      input: num(cw.total_input_tokens) ?? 0,
      output: num(cw.total_output_tokens) ?? 0,
      freshInput: Math.max(0, callInput - cacheRead - cacheWrite),
      cacheRead,
      cacheWrite,
    },
    costUsd: undefined,
    aiCredits: aiCreditsOf(input.ai_used),
    usingSubscription: false,
    rateLimits: undefined,
    pr: undefined,
    worktree: undefined,
  };
}
