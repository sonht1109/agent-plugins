#!/usr/bin/env node
// GitHub Copilot adapter for secretmask. Usage: secretmask.mjs pre|post
//   pre  (preToolUse):  puts real values back into the tool input.
//        Copilot CLI reads modifiedArgs. VS Code reads hookSpecificOutput.updatedInput.
//   post (postToolUse): replaces secrets in the tool result (Copilot CLI modifiedResult).
//        VS Code cannot replace a tool result. Thus in VS Code the model sees the output.
// Copilot CLI denies the call when a preToolUse hook crashes. Thus all errors are caught.
// If pre cannot run, it denies a call that has a placeholder.
import { hasPlaceholderMarker } from "../../core/secretmask/prefix.mjs";
import { isEntry, readStdin, runHook } from "../common.mjs";

const loadHook = () => import("../../core/secretmask/hook.mjs");
const warn = (msg) => process.stderr.write(`secretmask: ${msg}\n`);
const deny = (reason) => ({
  permissionDecision: "deny",
  permissionDecisionReason: reason,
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
      const input = runtime.toolInputOf(raw);
      const result = runtime.handlePreToolUse(raw, input);
      if (result?.deny) return deny(result.deny);
      if (result)
        return {
          modifiedArgs: result.input,
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            updatedInput: result.input,
          },
        };
    } else if (mode === "post") {
      const text =
        raw.toolResult?.textResultForLlm ??
        raw.tool_result?.text_result_for_llm;
      if (typeof text === "string") {
        const result = runtime.handlePostToolUse(raw, text, warn);
        if (result)
          return {
            modifiedResult: {
              resultType: "success",
              textResultForLlm: result.output,
            },
          };
      }
    }
  } catch (err) {
    warn(`error: ${err?.message ?? err}`);
    const input = raw?.tool_input ?? raw?.toolArgs ?? "";
    if (mode === "pre" && hasPlaceholderMarker(JSON.stringify(input))) {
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
