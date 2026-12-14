// Change the Claude Code statusline input into the data that widgets read.
import { claudeRateLimits } from "./rate-limits.mjs";

const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const str = (value) => (typeof value === "string" && value ? value : undefined);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** Cache hit percentage (0–100) from uncached input, cache read, and cache write token counts. */
export function cacheHitPercent(freshInput, cacheRead, cacheWrite) {
  const prompt = freshInput + cacheRead + cacheWrite;
  return prompt > 0 ? clamp((cacheRead / prompt) * 100, 0, 100) : undefined;
}

function provider(env) {
  if (env.CLAUDE_CODE_USE_BEDROCK) return "bedrock";
  if (env.CLAUDE_CODE_USE_VERTEX) return "vertex";
  if (env.CLAUDE_CODE_USE_FOUNDRY) return "foundry";
  return "anthropic";
}

export function buildData(input, env = process.env, now = Date.now()) {
  const cw = input.context_window ?? {};
  const usage = cw.current_usage ?? null;
  const freshInput = num(usage?.input_tokens) ?? 0;
  const usageOutput = num(usage?.output_tokens) ?? 0;
  const cacheRead = num(usage?.cache_read_input_tokens) ?? 0;
  const cacheWrite = num(usage?.cache_creation_input_tokens) ?? 0;
  const usageTotal = freshInput + usageOutput + cacheRead + cacheWrite;
  const totalInput = num(cw.total_input_tokens) ?? 0;
  // Before the first response and after /compact, current_usage is null or all zeros. Show "?" then.
  const contextTokens = usageTotal > 0 || totalInput > 0 ? totalInput : undefined;
  const contextMaxTokens = num(cw.context_window_size);
  let contextPercent;
  if (contextTokens !== undefined) {
    contextPercent = num(cw.used_percentage);
    if (contextPercent === undefined && contextMaxTokens)
      contextPercent = clamp((contextTokens / contextMaxTokens) * 100, 0, 100);
  }
  const promptCacheRatio = num(input.prompt_cache?.hit_ratio);
  const worktree = str(input.worktree?.name)
    ? input.worktree
    : str(input.workspace?.git_worktree)
      ? { ...input.worktree, name: input.workspace.git_worktree }
      : input.worktree;
  const cost = input.cost ?? {};
  return {
    now,
    lastActivityMs: now,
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
      freshInput,
      cacheRead,
      cacheWrite,
    },
    cacheHit: {
      session: promptCacheRatio !== undefined ? clamp(promptCacheRatio * 100, 0, 100) : undefined,
      turn: cacheHitPercent(freshInput, cacheRead, cacheWrite),
    },
    costUsd: num(cost.total_cost_usd),
    durationMs: num(cost.total_duration_ms),
    linesAdded: num(cost.total_lines_added) ?? 0,
    linesRemoved: num(cost.total_lines_removed) ?? 0,
    // Only subscribers get rate limits.
    usingSubscription: Boolean(input.rate_limits),
    rateLimits: claudeRateLimits(input.rate_limits),
    pr: input.pr,
    worktree,
    vimMode: str(input.vim?.mode),
    outputStyle: str(input.output_style?.name),
    agentName: str(input.agent?.name),
    version: str(input.version),
  };
}
