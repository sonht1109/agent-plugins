// Codex CLI sends a StatuslineState for the displayed thread on every MCP resource read.
import { cacheHitPercent } from "../data.mjs";

const number = (v) => (Number.isFinite(v) && v >= 0 ? v : undefined);
const text = (v) => (typeof v === "string" && v ? v : undefined);

function windowName(minutes) {
  if (!number(minutes)) return undefined;
  if (minutes % 1440 === 0) return `${minutes / 1440}d`;
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

function rateLimits(snapshots) {
  if (!Array.isArray(snapshots)) return undefined;
  const windows = [];
  for (const snapshot of snapshots) {
    for (const key of ["primary", "secondary"]) {
      const window = snapshot?.[`${key}_limit`];
      const usedPercent = number(window?.used_percent);
      if (usedPercent === undefined) continue;
      const id = windowName(window.window_minutes) ?? key;
      const name = text(snapshot.limit_name) ?? text(snapshot.limit_id);
      windows.push({
        id,
        label: snapshots.length > 1 && name ? `${name} ${id}` : id,
        usedPercent, // Codex can report overages above 100%.
        remainingPercent: Math.max(0, 100 - usedPercent),
        resetsAt: number(window.resets_at) ? window.resets_at * 1000 : undefined,
      });
    }
  }
  return windows.length ? windows : undefined;
}

export function buildCodexData(state, env = process.env, now = Date.now()) {
  const thread = state?.thread;
  const usage = thread?.usage;
  const context = usage?.context;
  const contextTokens = number(context?.used_tokens) || undefined;
  const contextMaxTokens = number(context?.context_window_size) || undefined;
  const percent =
    number(context?.used_percentage) ??
    (contextMaxTokens && contextTokens ? (contextTokens / contextMaxTokens) * 100 : undefined);

  // Session input includes both cache reads and writes. Context usage is independent.
  const total = usage?.total;
  const input = number(total?.total_input_tokens);
  const output = number(total?.output_tokens);
  const cacheRead = number(total?.cache_read_input_tokens);
  const cacheWrite = number(total?.cache_write_input_tokens);
  const freshInput = number(total?.other_input_tokens) ?? number(input - cacheRead - cacheWrite);

  return {
    now,
    lastActivityMs: undefined, // A periodic resource read is not a thread event.
    model: text(thread?.model?.display_name) ?? text(thread?.model?.id),
    provider: text(thread?.model?.provider),
    thinkingLevel: text(thread?.model?.reasoning_level),
    cwd: text(thread?.workspace?.cwd) ?? process.cwd(),
    sessionId: text(thread?.id),
    sessionName: text(thread?.name),
    version: text(state?.app?.cli_version),
    contextTokens,
    contextMaxTokens,
    contextPercent: contextTokens && percent !== undefined ? Math.min(100, percent) : undefined,
    tokens: { input, output, freshInput, cacheRead, cacheWrite },
    cacheHit: { session: cacheHitPercent(freshInput, cacheRead, cacheWrite) },
    costUsd: number(usage?.cost?.total_cost_usd),
    aiCredits: number(usage?.cost?.total_credits),
    creditUnit: "credits",
    rateLimits: rateLimits(state?.account?.rate_limits),
  };
}
