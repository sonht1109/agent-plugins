// OpenCode plugin for agent-guards: agentignore and secretmask in one plugin.
// OpenCode runs plugins in one process, so the secretmask sessions stay in memory.
// OpenCode calls each exported function as a plugin. Thus export only the plugin.
import type { Plugin } from "@opencode-ai/plugin";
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
  const workdir =
    typeof input.workdir === "string" && input.workdir.trim()
      ? path.resolve(directory, input.workdir)
      : directory;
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
export const AgentGuards: Plugin = async ({ directory }) => {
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

  // The part id is stable across turns. Thus a part gets the same placeholders each
  // time the history is redacted again.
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
  const restoreArgs = (sessionID: unknown, output: { args: any }) => {
    try {
      const session = getSession(sessionID);
      if (!session || !output?.args) return;
      if (!hasPlaceholderMarker(safeJson(output.args))) return;
      const restored = restoreDeep(output.args, session);
      const unknown = findUnknownPlaceholders(JSON.stringify(restored), session);
      if (unknown.length && config.blockUnknownPlaceholders) {
        throw new Error(unknownPlaceholderReason(unknown));
      }
      output.args = restored;
    } catch (err) {
      if (hasPlaceholderMarker(safeJson(output?.args))) {
        const msg = errorText(err);
        throw new Error(
          msg.startsWith("secretmask:")
            ? msg
            : `secretmask error: cannot restore placeholders (${msg})`,
        );
      }
      console.warn(`[secretmask] restore failed: ${errorText(err)}`);
    }
  };

  return {
    "tool.execute.before": async (input, output) => {
      guardPaths(input.tool, output?.args);
      restoreArgs(input?.sessionID, output);
    },

    "experimental.chat.messages.transform": async (_input, output) => {
      const msgs = output?.messages;
      if (!Array.isArray(msgs) || msgs.length === 0) return;
      const first: any = msgs[0];
      const session = getSession(
        first?.info?.sessionID ?? first?.parts?.[0]?.sessionID,
      );
      if (!session) return;

      for (const msg of msgs as any[]) {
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
              state[key] = redact(
                session,
                state[key],
                `${part.id ?? ""}:${key}`,
              );
          }
        }
      }
    },

    "experimental.text.complete": async (input, output) => {
      if (typeof output?.text !== "string" || !output.text) return;
      const session = getSession(input?.sessionID);
      if (session) output.text = restoreText(output.text, session);
    },

    "experimental.chat.system.transform": async (_input, output) => {
      if (!Array.isArray(output?.system)) return;
      if (output.system.some((s) => s.includes(MASKED_SECRETS_RULE))) return;
      output.system.push(MASKED_SECRETS_RULE);
    },
  };
};
