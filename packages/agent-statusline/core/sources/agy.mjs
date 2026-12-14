// Change the agy (Antigravity CLI) statusline input into the data that widgets read.
// agy sends JSON in almost the same shape as Claude Code. Only the differences are here.
import { buildData } from "../data.mjs";
import { agyRateLimits } from "../rate-limits.mjs";

const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const str = (value) => (typeof value === "string" && value ? value : undefined);

/** The session cost. agy sends `{ total_usd }`, a number, or a Claude Code cost object. */
function costOf(cost) {
  return num(cost) ?? num(cost?.total_usd) ?? num(cost?.total_cost_usd);
}

export function buildAgyData(input, env = process.env, now = Date.now()) {
  const data = buildData(input, env, now);
  const rateLimits = agyRateLimits(input.quota, input.model, now);
  return {
    ...data,
    provider: str(input.product) ?? "antigravity",
    thinkingLevel: str(input.model?.effort) ?? data.thinkingLevel,
    sessionId: str(input.conversation_id) ?? data.sessionId,
    sessionName: str(input.conversation_title) ?? data.sessionName,
    costUsd: costOf(input.cost),
    durationMs: num(input.cost?.total_duration_ms),
    usingSubscription: Boolean(str(input.plan_tier) || rateLimits),
    rateLimits,
    terminalWidth: num(input.terminal_width),
  };
}
