// OpenCode plugin for agent-guards: agentignore and secretmask in one plugin.
// OpenCode runs plugins in one process, so the secretmask sessions stay in memory.
// The default export works with two plugin APIs:
// - OpenCode 2 reads its "id" and calls "setup".
// - OpenCode 1 calls "server". OpenCode 1 also calls each exported function as a
//   plugin. Thus export only the default.
import path from "node:path";
import { evaluate } from "../../core/agentignore/engine.mjs";
import { MASKED_SECRETS_RULE } from "../../core/rule.mjs";
import {
  buildPatternSet,
  findUnknownPlaceholders,
  loadConfig,
  newRedactContext,
  PlaceholderSession,
  redactDeep,
  redactText,
  restoreDeep,
  restoreText,
  unknownPlaceholderReason,
} from "../../core/secretmask/engine.mjs";
import { hasPlaceholderMarker } from "../../core/secretmask/prefix.mjs";

// Map OpenCode tool names and args to the names that the engine knows.
const toEngineCall = (tool: string, args: any, directory: string) => {
  const input = args && typeof args === "object" ? { ...args } : {};
  let name = tool;
  if (tool === "list") name = "ls";
  if (tool === "apply_patch" && typeof input.patchText === "string") {
    input.input = input.patchText;
  }
  const dir = [input.workdir, input.cwd].find(
    (d) => typeof d === "string" && d.trim(),
  );
  const workdir = dir ? path.resolve(directory, dir) : directory;
  return { tool: name, input, cwd: workdir };
};

const errorText = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

const safeJson = (value: unknown) => {
  try {
    return JSON.stringify(value ?? null);
  } catch {
    return "";
  }
};

// The built-in secret rules are always on. "enabled" in the config turns on only
// the rules from the config.
function createGuards(directory: string | undefined) {
  const root = directory || process.cwd();
  const config = loadConfig(root);
  const patterns = buildPatternSet(config.patterns, config.enabled);
  const log = (msg: string) => {
    if (config.debug) console.log(`[secretmask] ${msg}`);
  };
  for (const e of patterns.errors)
    console.warn(`[secretmask] bad regex ignored: ${e}`);
  log(`config=${config.loadedFrom || "none"} rules=${patterns.regex.length}`);

  const sessions = new Map<string, PlaceholderSession>();
  const getSession = (sessionID: unknown) => {
    const key = String(sessionID ?? "");
    if (!key) return null;
    let session = sessions.get(key);
    if (!session) {
      session = new PlaceholderSession({
        prefix: config.prefix,
        ttlMs: config.ttlMs,
        maxMappings: config.maxMappings,
      });
      sessions.set(key, session);
    }
    session.cleanup();
    return session;
  };

  // The same text at the same source gets the same placeholders each time the
  // history is redacted again.
  const redact = (session: PlaceholderSession, text: string, source: string) =>
    redactText(text, patterns, session, newRedactContext(source)).text;

  // Throwing here stops the tool.
  const guardPaths = (tool: string, args: any) => {
    let decision;
    try {
      decision = evaluate(toEngineCall(tool, args, root));
    } catch (err) {
      // A guard error must not stop all tools. Log it and allow the call.
      console.warn(`[agentignore] check failed: ${errorText(err)}`);
      return;
    }
    if (decision?.block) throw new Error(decision.reason);
  };

  // A tool must not run with a placeholder in place of a real value.
  // Returns the input with the real values.
  const restoreInput = (sessionID: unknown, input: any) => {
    try {
      const session = getSession(sessionID);
      if (!session || !input) return input;
      if (!hasPlaceholderMarker(safeJson(input))) return input;
      const restored = restoreDeep(input, session);
      const unknown = findUnknownPlaceholders(JSON.stringify(restored), session);
      if (unknown.length && config.blockUnknownPlaceholders) {
        throw new Error(unknownPlaceholderReason(unknown));
      }
      return restored;
    } catch (err) {
      if (hasPlaceholderMarker(safeJson(input))) {
        const msg = errorText(err);
        throw new Error(
          msg.startsWith("secretmask:")
            ? msg
            : `secretmask error: cannot restore placeholders (${msg})`,
        );
      }
      console.warn(`[secretmask] restore failed: ${errorText(err)}`);
      return input;
    }
  };

  // OpenCode 1 history: messages with parts. The part id is stable across turns.
  // Thus a part gets the same placeholders each time the history is redacted again.
  const maskParts = (msgs: any[]) => {
    const first: any = msgs[0];
    const session = getSession(
      first?.info?.sessionID ?? first?.parts?.[0]?.sessionID,
    );
    if (!session) return;

    for (const msg of msgs) {
      for (const part of Array.isArray(msg?.parts) ? msg.parts : []) {
        if (!part) continue;
        if (
          (part.type === "text" || part.type === "reasoning") &&
          typeof part.text === "string"
        ) {
          part.text = redact(session, part.text, String(part.id ?? ""));
          continue;
        }
        if (
          part.type !== "tool" ||
          !part.state ||
          typeof part.state !== "object"
        )
          continue;
        const state = part.state;
        if (state.input && typeof state.input === "object") {
          state.input = redactDeep(
            state.input,
            patterns,
            session,
            `${part.id ?? ""}:input`,
          );
        }
        for (const key of ["output", "error", "raw"]) {
          if (typeof state[key] === "string")
            state[key] = redact(session, state[key], `${part.id ?? ""}:${key}`);
        }
      }
    }
  };

  // OpenCode 2 model request: messages with content parts. Text parts have no id,
  // so their place in the request is the source. Tool parts use the call id.
  const maskContent = (sessionID: unknown, msgs: any[]) => {
    const session = getSession(sessionID);
    if (!session) return;
    msgs.forEach((msg, i) => {
      const parts = Array.isArray(msg?.content) ? msg.content : [];
      parts.forEach((part: any, j: number) => {
        if (!part || typeof part !== "object") return;
        const where = part.id ? String(part.id) : `${i}:${j}`;
        // A changed reasoning text with a provider signature is refused.
        const text =
          part.type === "text" ||
          part.type === "compaction" ||
          (part.type === "reasoning" && !part.encrypted);
        if (text && typeof part.text === "string") {
          part.text = redact(session, part.text, where);
        } else if (part.type === "tool-call" && part.input && typeof part.input === "object") {
          part.input = redactDeep(part.input, patterns, session, `${where}:input`);
        } else if (part.type === "tool-result" && part.result && typeof part.result === "object") {
          const result = part.result;
          if (result.type === "content" && Array.isArray(result.value)) {
            result.value = result.value.map((c: any, k: number) =>
              c?.type === "text" && typeof c.text === "string"
                ? { ...c, text: redact(session, c.text, `${where}:output:${k}`) }
                : c,
            );
          } else if (typeof result.value === "string") {
            result.value = redact(session, result.value, `${where}:output`);
          } else if (result.value && typeof result.value === "object") {
            result.value = redactDeep(result.value, patterns, session, `${where}:output`);
          }
        }
      });
    });
  };

  // If the mask fails, the text goes to the model without a mask.
  const safely = (what: string, work: () => void) => {
    try {
      work();
    } catch (err) {
      console.warn(`[secretmask] ${what} failed: ${errorText(err)}`);
    }
  };

  return {
    guardPaths,
    restoreInput,
    maskParts: (msgs: any[]) => safely("mask", () => maskParts(msgs)),
    maskContent: (sessionID: unknown, msgs: any[]) =>
      safely("mask", () => maskContent(sessionID, msgs)),
    restoreReply: (sessionID: unknown, text: string) => {
      const session = getSession(sessionID);
      return session ? restoreText(text, session) : text;
    },
  };
}

const hasRule = (texts: unknown[]) =>
  texts.some((s) => typeof s === "string" && s.includes(MASKED_SECRETS_RULE));

// OpenCode 1 plugin.
async function server({ directory }: { directory?: string }) {
  const guards = createGuards(directory);
  return {
    "tool.execute.before": async (input: any, output: any) => {
      guards.guardPaths(input.tool, output?.args);
      if (output) output.args = guards.restoreInput(input?.sessionID, output.args);
    },

    "experimental.chat.messages.transform": async (_input: any, output: any) => {
      const msgs = output?.messages;
      if (Array.isArray(msgs) && msgs.length) guards.maskParts(msgs);
    },

    "experimental.text.complete": async (input: any, output: any) => {
      if (typeof output?.text !== "string" || !output.text) return;
      output.text = guards.restoreReply(input?.sessionID, output.text);
    },

    "experimental.chat.system.transform": async (_input: any, output: any) => {
      if (!Array.isArray(output?.system) || hasRule(output.system)) return;
      output.system.push(MASKED_SECRETS_RULE);
    },
  };
}

// OpenCode 2 plugin. OpenCode 2 has no hook for the reply text, so placeholders in
// a reply are not restored.
async function setup(ctx: any) {
  const guards = createGuards(ctx?.location?.directory);
  // A rejected hook stops the tool call.
  await ctx.tool.hook("execute.before", async (event: any) => {
    guards.guardPaths(event.tool, event.input);
    event.input = guards.restoreInput(event.sessionID, event.input);
  });
  await ctx.session.hook("context", async (event: any) => {
    if (Array.isArray(event.system) && !hasRule(event.system.map((p: any) => p?.text))) {
      event.system.push({ type: "text", text: MASKED_SECRETS_RULE });
    }
    if (Array.isArray(event.messages)) guards.maskContent(event.sessionID, event.messages);
  });
  // Compaction and title requests also send the history to the model.
  for (const name of ["compaction", "title", "generate"]) {
    await ctx.session.hook(name, async (event: any) => {
      if (Array.isArray(event.messages)) guards.maskContent(event.sessionID, event.messages);
    });
  }
}

export default { id: "agent-guards", setup, server };
