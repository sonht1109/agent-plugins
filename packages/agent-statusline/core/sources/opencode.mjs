// Read the statusline data from an OpenCode 2 TUI plugin context.
// Each read is guarded, so an OpenCode API change hides one widget and does not stop the footer.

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
  return { metrics: m, costBreakdown: [...costs.values()] };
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
  const created = num(session?.time?.created);
  return {
    now,
    model: str(modelInfo?.name) ?? str(ref?.id),
    provider: str(ref?.providerID),
    thinkingLevel: str(ref?.variant),
    cwd: str(location?.directory) ?? process.cwd(),
    sessionId: str(session?.id),
    sessionName: str(session?.title),
    contextTokens,
    contextMaxTokens,
    contextPercent,
    // OpenCode gives the session totals. Reasoning tokens count as output.
    tokens: {
      input: num(t?.input) ?? 0,
      output: (num(t?.output) ?? 0) + (num(t?.reasoning) ?? 0),
      freshInput: num(t?.input) ?? 0,
      cacheRead: num(t?.cache?.read) ?? 0,
      cacheWrite: num(t?.cache?.write) ?? 0,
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
