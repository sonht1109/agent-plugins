#!/usr/bin/env node
// Claude Code PreToolUse adapter for the agentignore engine.
// If the guard fails, the tool call continues. The guard must not stop all work.
import { isEntry, readStdin, runHook } from "../common.mjs";

const loadEngine = () => import("../../core/agentignore/engine.mjs");

/**
 * Returns the hook output for the hook input text, or null to allow the call.
 * @param {string} text
 * @param {{ selfFiles?: string[], engine?: object }} [options]
 */
export async function respond(text, { selfFiles = [], engine } = {}) {
  try {
    const { evaluate, parseHookInput } = engine ?? (await loadEngine());
    const decision = evaluate(parseHookInput(text), { selfFiles });
    if (decision?.block) {
      return {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: decision.reason,
        },
      };
    }
  } catch (err) {
    process.stderr.write(`agentignore error: ${err?.message ?? err}\n`);
  }
  return null;
}

/** @param {{ selfFiles?: string[] }} [options] */
export async function main(options = {}) {
  const out = await respond(await readStdin(), options);
  if (out) process.stdout.write(JSON.stringify(out));
}

if (isEntry(import.meta.url)) await runHook(() => main(), "agentignore");
