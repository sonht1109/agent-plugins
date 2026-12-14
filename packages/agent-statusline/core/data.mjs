// Change the Claude Code statusline input into the data that widgets read.
import { claudeRateLimits } from "./rate-limits.mjs";

const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const str = (value) => (typeof value === "string" && value ? value : undefined);

function provider(env) {
  if (env.CLAUDE_CODE_USE_BEDROCK) return "bedrock";
  if (env.CLAUDE_CODE_USE_VERTEX) return "vertex";
  if (env.CLAUDE_CODE_USE_FOUNDRY) return "foundry";
  return "anthropic";
}

export function buildData(input, env = process.env, now = Date.now()) {
  const cw = input.context_window ?? {};
  const usage = cw.current_usage ?? null;
  const totalInput = num(cw.total_input_tokens) ?? 0;
  // Before the first response and after /compact there is no usage. Show "?" then.
  const contextTokens = usage || totalInput > 0 ? totalInput : undefined;
  const contextMaxTokens = num(cw.context_window_size);
  let contextPercent;
  if (contextTokens !== undefined) {
    contextPercent = num(cw.used_percentage);
    if (contextPercent === undefined && contextMaxTokens)
      contextPercent = Math.min(100, Math.max(0, (contextTokens / contextMaxTokens) * 100));
  }
  const cost = input.cost ?? {};
  return {
    now,
    model: str(input.model?.display_name) ?? str(input.model?.id),
    provider: provider(env),
    thinkingLevel: str(input.effort?.level),
    cwd: str(input.workspace?.current_dir) ?? str(input.cwd) ?? process.cwd(),
    sessionId: str(input.session_id),
    sessionName: str(input.session_name),
    contextTokens,
    contextMaxTokens,
    contextPercent,
    tokens: {
      input: totalInput,
      output: num(cw.total_output_tokens) ?? 0,
      freshInput: num(usage?.input_tokens) ?? 0,
      cacheRead: num(usage?.cache_read_input_tokens) ?? 0,
      cacheWrite: num(usage?.cache_creation_input_tokens) ?? 0,
    },
    costUsd: num(cost.total_cost_usd),
    durationMs: num(cost.total_duration_ms),
    linesAdded: num(cost.total_lines_added) ?? 0,
    linesRemoved: num(cost.total_lines_removed) ?? 0,
    // Only subscribers get rate limits.
    usingSubscription: Boolean(input.rate_limits),
    rateLimits: claudeRateLimits(input.rate_limits),
    pr: input.pr,
    worktree: input.worktree,
    vimMode: str(input.vim?.mode),
    outputStyle: str(input.output_style?.name),
    agentName: str(input.agent?.name),
    version: str(input.version),
  };
}
