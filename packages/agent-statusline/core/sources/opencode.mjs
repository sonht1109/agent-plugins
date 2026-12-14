// Read the statusline data from an OpenCode 2 TUI plugin context.
// Each read is guarded, so an OpenCode API change hides one widget and does not stop the footer.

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

function findModel(models, ref) {
  if (!Array.isArray(models) || !ref) return undefined;
  return models.find((m) => m?.providerID === ref.providerID && (m.id === ref.id || m.modelID === ref.id));
}

// The tokens in the context: all tokens of the last assistant message, as the OpenCode footer counts them.
function lastAssistant(messages) {
  if (!Array.isArray(messages)) return undefined;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m?.type === "assistant" && m.tokens) return m;
  }
  return undefined;
}

function tokenSum(t) {
  return (
    (num(t?.input) ?? 0) +
    (num(t?.output) ?? 0) +
    (num(t?.reasoning) ?? 0) +
    (num(t?.cache?.read) ?? 0) +
    (num(t?.cache?.write) ?? 0)
  );
}

/** Message counts, token totals, and the cost of each model, from the session messages. */
export function messageMetrics(messages) {
  const m = {
    userMessages: 0,
    assistantMessages: 0,
    toolResults: 0,
    compactions: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    firstMs: undefined,
    lastMs: undefined,
  };
  const cache = { read: 0, write: 0 };
  const costs = new Map();
  for (const msg of Array.isArray(messages) ? messages : []) {
    if (!msg || typeof msg !== "object") continue;
    const created = num(msg.time?.created);
    const end = num(msg.time?.completed) ?? created;
    if (created !== undefined) m.firstMs = Math.min(m.firstMs ?? created, created);
    if (end !== undefined) m.lastMs = Math.max(m.lastMs ?? end, end);
    if (msg.type === "user") m.userMessages += 1;
    else if (msg.type === "compaction") m.compactions += 1;
    if (msg.type !== "assistant") continue;
    m.assistantMessages += 1;
    if (Array.isArray(msg.content)) m.toolResults += msg.content.filter((part) => part?.type === "tool").length;
    const t = msg.tokens;
    m.inputTokens += num(t?.input) ?? 0;
    m.outputTokens += (num(t?.output) ?? 0) + (num(t?.reasoning) ?? 0);
    m.totalTokens += tokenSum(t);
    cache.read += num(t?.cache?.read) ?? 0;
    cache.write += num(t?.cache?.write) ?? 0;
    const cost = num(msg.cost);
    if (cost > 0) {
      const provider = str(msg.model?.providerID);
      const model = str(msg.model?.id);
      const key = `${provider ?? ""}\0${model ?? ""}`;
      const item = costs.get(key) ?? { provider, model, cost: 0 };
      item.cost += cost;
      costs.set(key, item);
    }
  }
  return { metrics: m, cache, costBreakdown: [...costs.values()] };
}

// True when any background job belongs to `targetId` or one of its descendant sessions.
function hasDescendantJob(jobs, targetId, parentOf) {
  return jobs.some((job) => {
    const seen = new Set();
    let cur = job?.kind === "subagent" ? job.childSessionID : job?.sessionID;
    while (cur && !seen.has(cur)) {
      if (cur === targetId) return true;
      seen.add(cur);
      cur = parentOf(cur) ?? (job.kind === "subagent" && cur === job.childSessionID ? job.sessionID : undefined);
    }
    return false;
  });
}

function plural(count, noun) {
  return count > 0 ? `${count} ${noun}${count === 1 ? "" : "s"}` : undefined;
}

/**
 * Live OpenCode footer status (loading/running, subagents, background scripts/shells, shell mode).
 * Reads from OpenCode's reactive `ctx.data` store and slot `input`. Every read is guarded.
 */
export function readOpencodeStatus({ ctx, sessionID, mode }) {
  const session = sessionID ? safe(() => ctx.data.session.get(sessionID)) : undefined;
  const location = session?.location ?? safe(() => ctx.location) ?? safe(() => ctx.data.location.default());
  const running = Boolean(sessionID && safe(() => ctx.data.session.status(sessionID)) === "running");
  const shellMode = mode === "shell";

  const rawJobs = sessionID ? safe(() => ctx.data.job.list(sessionID)) : undefined;
  const jobs = Array.isArray(rawJobs) ? rawJobs : [];
  const scripts = jobs.filter((j) => j?.kind === "codemode" && j.sessionID === sessionID).length;

  const rawFamily = sessionID ? safe(() => ctx.data.session.family(sessionID)) : undefined;
  const family = Array.isArray(rawFamily) ? rawFamily : [];
  const parentOf = (id) => safe(() => ctx.data.session.get(id)?.parentID);
  const subagents = family.filter(
    (id) =>
      id !== sessionID &&
      (safe(() => ctx.data.session.status(id)) === "running" || hasDescendantJob(jobs, id, parentOf)),
  ).length;

  const bySession = sessionID ? safe(() => ctx.data.shell.listBySession(sessionID)) : undefined;
  const byLocation =
    bySession === undefined && sessionID
      ? safe(() => ctx.data.shell.list(location))?.filter((s) => s?.metadata?.sessionID === sessionID)
      : undefined;
  const rawShells = bySession ?? byLocation;
  const shells = Array.isArray(rawShells) ? rawShells.length : 0;

  const backgroundParts = [plural(scripts, "script"), plural(subagents, "subagent"), plural(shells, "shell")].filter(
    Boolean,
  );
  const childShortcut =
    backgroundParts.length > 0 ? str(safe(() => ctx.keymap.shortcuts("session.child.first")?.[0])) : undefined;
  const defaultChildTab = subagents > 0 ? "subagents" : scripts > 0 ? "scripts" : shells > 0 ? "shell" : undefined;

  return {
    running,
    shellMode,
    scripts,
    subagents,
    shells,
    backgroundLabel: backgroundParts.join(" · "),
    childShortcut,
    defaultChildTab,
    visible: running || shellMode || backgroundParts.length > 0,
  };
}

/** The widget data for OpenCode. `sessionID` is undefined on the home screen. */
export function buildOpencodeData({ ctx, sessionID, now = Date.now() }) {
  const session = sessionID ? safe(() => ctx.data.session.get(sessionID)) : undefined;
  const location = session?.location ?? safe(() => ctx.location) ?? safe(() => ctx.data.location.default());
  const models = safe(() => ctx.data.location.model.list(location));
  // The prompt's selected model is the model of the next message.
  const selected = safe(() => ctx.ui.model.current());
  const ref = selected
    ? { id: selected.modelID, providerID: selected.providerID, variant: selected.variant }
    : session?.model;
  const modelInfo = findModel(models, ref);

  const messages = session ? safe(() => ctx.data.session.message.list(session.id)) : undefined;
  const last = lastAssistant(messages);
  const counted = session ? messageMetrics(messages) : undefined;
  const contextTokens = last ? tokenSum(last.tokens) : undefined;
  const contextMaxTokens = num(findModel(models, last?.model ?? ref)?.limit?.context);
  const contextPercent =
    contextTokens !== undefined && contextMaxTokens
      ? Math.min(100, Math.max(0, (contextTokens / contextMaxTokens) * 100))
      : undefined;

  const t = session?.tokens;
  const input = num(t?.input) ?? counted?.metrics.inputTokens ?? 0;
  const output = t ? (num(t.output) ?? 0) + (num(t.reasoning) ?? 0) : (counted?.metrics.outputTokens ?? 0);
  const cacheRead = num(t?.cache?.read) ?? counted?.cache.read ?? 0;
  const cacheWrite = num(t?.cache?.write) ?? counted?.cache.write ?? 0;
  const total = t ? tokenSum(t) : (counted?.metrics.totalTokens ?? 0);
  const created = num(session?.time?.created);
  return {
    now,
    lastActivityMs: counted?.metrics.lastMs,
    model: str(modelInfo?.name) ?? str(ref?.id),
    provider: str(ref?.providerID),
    thinkingLevel: str(ref?.variant),
    cwd: str(location?.directory) ?? process.cwd(),
    sessionId: str(session?.id),
    sessionName: str(session?.title),
    contextTokens,
    contextMaxTokens,
    contextPercent,
    // OpenCode gives the session totals (falling back to message sums). Reasoning tokens count as output.
    tokens: {
      input,
      output,
      freshInput: input,
      cacheRead,
      cacheWrite,
      total,
    },
    cacheHit: {
      session: cacheHitPercent(input, cacheRead, cacheWrite),
      turn: last
        ? cacheHitPercent(
            num(last.tokens?.input) ?? 0,
            num(last.tokens?.cache?.read) ?? 0,
            num(last.tokens?.cache?.write) ?? 0,
          )
        : undefined,
    },
    costUsd: session ? (num(safe(() => ctx.data.session.cost(session.id))) ?? num(session.cost)) : undefined,
    durationMs: created === undefined ? undefined : Math.max(0, now - created),
    linesAdded: 0,
    linesRemoved: 0,
    usingSubscription: false,
    metrics: counted?.metrics,
    costBreakdown: counted?.costBreakdown,
  };
}
