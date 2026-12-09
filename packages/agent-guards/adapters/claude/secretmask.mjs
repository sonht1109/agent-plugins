#!/usr/bin/env node
// Claude Code adapter for secretmask. Usage: secretmask.mjs pre|post
//   pre  (PreToolUse):  puts real values back into the tool input (updatedInput).
//   post (PostToolUse): replaces secrets in the tool output (updatedToolOutput).
// If pre cannot run, it denies a call that has a placeholder. Other errors let the
// call continue.
import { hasPlaceholderMarker } from "../../core/secretmask/prefix.mjs";
import { isEntry, readStdin, runHook } from "../common.mjs";

const loadHook = () => import("../../core/secretmask/hook.mjs");
const warn = (msg) => process.stderr.write(`secretmask: ${msg}\n`);
const deny = (reason) => ({
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: reason,
  },
});

/**
 * Returns the hook output for the hook input text, or null for no change.
 * @param {"pre" | "post"} mode
 * @param {string} text
 * @param {{ hook?: object }} [options]
 */
export async function respond(mode, text, { hook } = {}) {
  let raw = null;
  try {
    raw = JSON.parse(text);
    const runtime = hook ?? (await loadHook());
    if (mode === "pre") {
      const result = runtime.handlePreToolUse(raw, raw.tool_input);
      if (result?.deny) return deny(result.deny);
      if (result)
        return {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            updatedInput: result.input,
          },
        };
    } else if (mode === "post") {
      const result = runtime.handlePostToolUse(raw, raw.tool_response, warn);
      if (result)
        return {
          hookSpecificOutput: {
            hookEventName: "PostToolUse",
            updatedToolOutput: result.output,
          },
        };
    }
  } catch (err) {
    warn(`error: ${err?.message ?? err}`);
    if (
      mode === "pre" &&
      hasPlaceholderMarker(JSON.stringify(raw?.tool_input ?? ""))
    ) {
      return deny(
        `secretmask error: cannot restore placeholders (${err?.message ?? err})`,
      );
    }
  }
  return null;
}

/** @param {"pre" | "post"} mode */
export async function main(mode = process.argv[2]) {
  const out = await respond(mode, await readStdin());
  if (out) process.stdout.write(JSON.stringify(out));
}

if (isEntry(import.meta.url)) await runHook(() => main(), "secretmask");
