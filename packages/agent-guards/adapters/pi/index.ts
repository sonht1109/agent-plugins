// Pi extension for agent-guards: agentignore and secretmask.
// Pi runs extensions in one process, so the secretmask sessions stay in memory.
// Pi blocks the tool when a tool_call handler throws. Thus each handler catches its
// errors and decides: an agentignore error allows the call, and a secretmask error
// blocks the call only when the input has a placeholder.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { evaluate } from "../../core/agentignore/engine.mjs";
import { MASKED_SECRETS_RULE } from "../../core/rule.mjs";
import {
  buildPatternSet,
  findUnknownPlaceholders,
  loadConfig,
  mapStrings,
  newRedactContext,
  PlaceholderSession,
  redactDeep,
  redactText,
  restoreDeep,
  unknownPlaceholderReason,
} from "../../core/secretmask/engine.mjs";
import { hasPlaceholderMarker } from "../../core/secretmask/prefix.mjs";

// Pi tool names that differ from the names that the engine knows.
const TOOL_NAMES: Record<string, string> = { find: "glob" };

const errorText = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

const safeJson = (value: unknown) => {
  try {
    return JSON.stringify(value ?? null);
  } catch {
    return "";
  }
};

const warn = (msg: string) => console.warn(`[agent-guards] ${msg}`);

// Puts back the placeholder for each real value that the session knows. A
// restored value does not always match a secret rule, so masking alone can miss it.
const remaskKnown = (value: any, session: PlaceholderSession) => {
  const pairs = [...session.forward]
    .filter(([, original]) => typeof original === "string" && original)
    .sort((a, b) => b[1].length - a[1].length);
  if (!pairs.length) return value;
  return mapStrings(value, (s: string) => {
    let out = s;
    for (const [placeholder, original] of pairs) {
      if (out.includes(original)) out = out.split(original).join(placeholder);
    }
    return out;
  });
};

type Guard = {
  config: any;
  patterns: any;
};

// The most masked inputs that are kept for the context handler.
const MAX_MASKED_INPUTS = 1000;

export default function agentGuards(pi: ExtensionAPI): void {
  const guards = new Map<string, Guard>();
  const sessions = new Map<string, PlaceholderSession>();
  // The input of each restored call, as the model wrote it. Pi keeps the restored
  // input in the stored call, and the mapping of a placeholder can expire.
  const maskedInputs = new Map<string, any>();

  const keepMaskedInput = (id: unknown, input: any) => {
    if (typeof id !== "string" || !id) return;
    maskedInputs.delete(id);
    maskedInputs.set(id, mapStrings(input, (s: string) => s));
    if (maskedInputs.size > MAX_MASKED_INPUTS) {
      maskedInputs.delete(maskedInputs.keys().next().value!);
    }
  };

  const cwdOf = (ctx: any): string => ctx?.cwd || process.cwd();

  // The config is read one time for each working folder.
  const guardFor = (cwd: string): Guard => {
    let guard = guards.get(cwd);
    if (!guard) {
      const config = loadConfig(cwd);
      const patterns = buildPatternSet(config.patterns, config.enabled);
      for (const e of patterns.errors) warn(`bad regex ignored: ${e}`);
      guard = { config, patterns };
      guards.set(cwd, guard);
    }
    return guard;
  };

  const sessionKey = (ctx: any): string => {
    try {
      const id = ctx?.sessionManager?.getSessionId?.();
      if (id) return `session:${id}`;
    } catch {
      // Use the folder as the key.
    }
    return `cwd:${cwdOf(ctx)}`;
  };

  const sessionFor = (ctx: any) => {
    const { config } = guardFor(cwdOf(ctx));
    const key = sessionKey(ctx);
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

  /** A masker for one event. It gets the session one time. */
  const maskerFor = (ctx: any) => {
    const { patterns } = guardFor(cwdOf(ctx));
    const session = sessionFor(ctx);
    return {
      patterns,
      session,
      mask: (text: string, source: string) =>
        redactText(text, patterns, session, newRedactContext(source)).text,
    };
  };

  pi.on("tool_call", async (event: any, ctx: any) => {
    try {
      const decision = evaluate({
        tool: TOOL_NAMES[event.toolName] ?? event.toolName,
        input: event.input,
        cwd: cwdOf(ctx),
      });
      if (decision?.block) return { block: true, reason: decision.reason };
    } catch (err) {
      warn(`agentignore check failed: ${errorText(err)}`);
    }

    try {
      const input = event.input;
      if (!input || typeof input !== "object") return;
      if (!hasPlaceholderMarker(safeJson(input))) return;
      const { config } = guardFor(cwdOf(ctx));
      const session = sessionFor(ctx);
      const restored = restoreDeep(input, session);
      const unknown = findUnknownPlaceholders(JSON.stringify(restored), session);
      if (unknown.length && config.blockUnknownPlaceholders) {
        return { block: true, reason: unknownPlaceholderReason(unknown) };
      }
      keepMaskedInput(event.toolCallId, input);
      // Pi reads the mutated input. A new object has no effect.
      for (const key of Object.keys(restored)) input[key] = restored[key];
    } catch (err) {
      if (hasPlaceholderMarker(safeJson(event?.input))) {
        return {
          block: true,
          reason: `secretmask error: cannot restore placeholders (${errorText(err)})`,
        };
      }
      warn(`secretmask restore failed: ${errorText(err)}`);
    }
    return undefined;
  });

  pi.on("tool_result", async (event: any, ctx: any) => {
    try {
      if (!Array.isArray(event?.content)) return undefined;
      const { patterns, session, mask } = maskerFor(ctx);
      const id = event.toolCallId ?? "";
      let changed = false;
      const content = event.content.map((part: any, i: number) => {
        if (part?.type !== "text" || typeof part.text !== "string") return part;
        const text = mask(part.text, `${id}:${i}`);
        if (text === part.text) return part;
        changed = true;
        return { ...part, text };
      });
      // Pi drops structuredContent when only content comes back, so return both.
      const structured = event.structuredContent;
      if (structured === undefined) return changed ? { content } : undefined;
      const structuredContent = redactDeep(structured, patterns, session, `${id}:structured`);
      if (safeJson(structuredContent) !== safeJson(structured)) changed = true;
      return changed ? { content, structuredContent } : undefined;
    } catch (err) {
      warn(`secretmask mask failed: ${errorText(err)}`);
      return undefined;
    }
  });

  pi.on("context", async (event: any, ctx: any) => {
    try {
      if (!Array.isArray(event?.messages)) return undefined;
      const { patterns, session, mask } = maskerFor(ctx);
      let changed = false;
      const maskText = (text: string, source: string) => {
        const out = mask(text, source);
        if (out !== text) changed = true;
        return out;
      };

      event.messages.forEach((msg: any, m: number) => {
        if (!["user", "assistant", "toolResult"].includes(msg?.role)) return;
        // The source must be the same each time this message is masked again.
        const id =
          msg.role === "toolResult"
            ? String(msg.toolCallId ?? m)
            : `${msg.role}:${msg.timestamp ?? m}`;
        if (typeof msg.content === "string") {
          msg.content = maskText(msg.content, `${id}:0`);
          return;
        }
        if (!Array.isArray(msg.content)) return;
        msg.content.forEach((part: any, i: number) => {
          if (part?.type === "text" && typeof part.text === "string") {
            part.text = maskText(part.text, `${id}:${i}`);
          } else if (
            part?.type === "thinking" &&
            typeof part.thinking === "string"
          ) {
            part.thinking = maskText(part.thinking, `${id}:${i}`);
          } else if (
            part?.type === "toolCall" &&
            part.arguments &&
            typeof part.arguments === "object"
          ) {
            // The tool_call handler restores real values in place, so the stored
            // call can hold them. Mask them again before the model sees them.
            const before = JSON.stringify(part.arguments);
            const masked = redactDeep(
              remaskKnown(maskedInputs.get(part.id) ?? part.arguments, session),
              patterns,
              session,
              `${id}:${i}:args`,
            );
            if (JSON.stringify(masked) !== before) {
              part.arguments = masked;
              changed = true;
            }
          }
        });
      });
      return changed ? { messages: event.messages } : undefined;
    } catch (err) {
      warn(`secretmask history mask failed: ${errorText(err)}`);
      return undefined;
    }
  });

  pi.on("before_agent_start", async (event: any) => {
    try {
      const prompt = String(event?.systemPrompt ?? "");
      if (prompt.includes(MASKED_SECRETS_RULE)) return undefined;
      return { systemPrompt: `${prompt}\n\n${MASKED_SECRETS_RULE}` };
    } catch (err) {
      warn(`rule not added: ${errorText(err)}`);
      return undefined;
    }
  });
}
