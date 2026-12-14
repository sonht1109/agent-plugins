// Read the statusline data from a pi extension context.
// The data names follow pi-footer src/index.ts. Each read is guarded, so a pi API change
// hides one widget and does not stop the footer.

import { cacheHitPercent } from "../data.mjs";

const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const str = (value) => (typeof value === "string" && value ? value : undefined);

function safe(read) {
  try {
    return read();
  } catch {
    return undefined;
  }
}

function timestampMs(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function addCost(costs, provider, model, cost) {
  if (!(cost > 0)) return;
  const key = `${provider ?? ""}\0${model ?? ""}`;
  const item = costs.get(key) ?? { provider: str(provider), model: str(model), cost: 0 };
  item.cost += cost;
  costs.set(key, item);
}

/**
 * Session totals and message counts from the entries of the current branch.
 * Usage entries (for example cache warming) count in the tokens and the cost, as pi counts them.
 */
export function sessionMetrics(entries) {
  const m = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: 0,
    userMessages: 0,
    assistantMessages: 0,
    toolResults: 0,
    compactions: 0,
    firstMs: undefined,
    lastMs: undefined,
    lastTurn: undefined,
  };
  const costs = new Map();
  const addUsage = (usage, provider, model) => {
    if (!usage || typeof usage !== "object") return;
    const input = num(usage.input) ?? 0;
    const output = num(usage.output) ?? 0;
    const cacheRead = num(usage.cacheRead) ?? 0;
    const cacheWrite = num(usage.cacheWrite) ?? 0;
    const cost = num(usage.cost?.total) ?? 0;
    m.input += input;
    m.output += output;
    m.cacheRead += cacheRead;
    m.cacheWrite += cacheWrite;
    m.totalTokens += num(usage.totalTokens) || input + output + cacheRead + cacheWrite;
    m.cost += cost;
    addCost(costs, provider, model, cost);
  };
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || typeof entry !== "object") continue;
    if (entry.type === "compaction") m.compactions += 1;
    const message = entry.message;
    if (!message || typeof message !== "object") {
      if (entry.usage) addUsage(entry.usage, entry.provider, entry.model);
      continue;
    }
    const at = timestampMs(message.timestamp ?? entry.timestamp);
    if (at !== undefined) {
      m.firstMs = Math.min(m.firstMs ?? at, at);
      m.lastMs = Math.max(m.lastMs ?? at, at);
    }
    if (message.role === "user") m.userMessages += 1;
    else if (message.role === "toolResult") m.toolResults += 1;
    else if (message.role === "compactionSummary") m.compactions += 1;
    else if (message.role === "assistant") {
      m.assistantMessages += 1;
      if (message.usage && typeof message.usage === "object") {
        addUsage(message.usage, message.provider, message.model);
        m.lastTurn = {
          freshInput: num(message.usage.input) ?? 0,
          cacheRead: num(message.usage.cacheRead) ?? 0,
          cacheWrite: num(message.usage.cacheWrite) ?? 0,
        };
      }
    }
  }
  return { ...m, costBreakdown: [...costs.values()] };
}

// pi gives the text verbosity only for the OpenAI Codex Responses API. Its default there is "low".
function textVerbosity(model, live) {
  if (model?.api !== "openai-codex-responses") return undefined;
  return live ?? "low";
}

/**
 * The widget data for pi. `ctx` is the extension context, `pi` is the extension API.
 * `footerData` gives the statuses of other extensions. `extras` holds values that the extension
 * gets from pi events: `eventValues` (a Map) and `textVerbosity`.
 */
export function buildPiData({ ctx, pi, footerData, extras = {}, now = Date.now() }) {
  const model = safe(() => ctx.model);
  const usage = safe(() => ctx.getContextUsage());
  const totals = sessionMetrics(safe(() => ctx.sessionManager.getBranch()));
  const contextTokens = num(usage?.tokens);
  const contextMaxTokens = num(usage?.contextWindow);
  let contextPercent;
  if (contextTokens !== undefined) {
    contextPercent = num(usage?.percent);
    if (contextPercent === undefined && contextMaxTokens)
      contextPercent = Math.min(100, Math.max(0, (contextTokens / contextMaxTokens) * 100));
  }
  return {
    now,
    lastActivityMs: totals.lastMs,
    model: str(model?.id),
    provider: str(model?.provider),
    thinkingLevel: model?.reasoning ? str(safe(() => pi.getThinkingLevel())) : undefined,
    cwd: str(safe(() => ctx.cwd)) ?? process.cwd(),
    sessionId: str(safe(() => ctx.sessionManager.getSessionId())),
    sessionName: str(safe(() => pi.getSessionName())),
    contextTokens,
    contextMaxTokens,
    contextPercent,
    // pi gives the session totals, as pi-footer shows them.
    tokens: {
      input: totals.input,
      output: totals.output,
      freshInput: totals.input,
      cacheRead: totals.cacheRead,
      cacheWrite: totals.cacheWrite,
      total: totals.totalTokens,
    },
    cacheHit: {
      session: cacheHitPercent(totals.input, totals.cacheRead, totals.cacheWrite),
      turn: totals.lastTurn
        ? cacheHitPercent(totals.lastTurn.freshInput, totals.lastTurn.cacheRead, totals.lastTurn.cacheWrite)
        : undefined,
    },
    costUsd: totals.cost,
    durationMs: totals.firstMs === undefined ? undefined : Math.max(0, now - totals.firstMs),
    linesAdded: 0,
    linesRemoved: 0,
    usingSubscription: Boolean(model && safe(() => ctx.modelRegistry.isUsingOAuth(model))),
    metrics: {
      userMessages: totals.userMessages,
      assistantMessages: totals.assistantMessages,
      toolResults: totals.toolResults,
      compactions: totals.compactions,
      inputTokens: totals.input,
      outputTokens: totals.output,
      totalTokens: totals.totalTokens,
      firstMs: totals.firstMs,
      lastMs: totals.lastMs,
    },
    costBreakdown: totals.costBreakdown,
    activeToolCount: safe(() => pi.getActiveTools().length),
    textVerbosity: textVerbosity(model, extras.textVerbosity),
    extensionStatuses: safe(() => footerData?.getExtensionStatuses()),
    eventValues: extras.eventValues,
  };
}
