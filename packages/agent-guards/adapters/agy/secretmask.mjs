#!/usr/bin/env node
// agy (Antigravity CLI) adapter for secretmask. Usage: secretmask.mjs pre|post
//   pre  (PreToolUse):  puts real values back into the tool arguments (overwrite).
//   post (PostToolUse): replaces secrets in the tool result (overwriteResult).
// The output has no "decision" key. With "allow", agy would skip its own permission check.
// If pre cannot run, it denies a call that has a placeholder. Other errors let the
// call continue.
import { hasPlaceholderMarker } from "../../core/secretmask/prefix.mjs";
import { isEntry, readStdin, runHook } from "../common.mjs";

const loadHook = () => import("../../core/secretmask/hook.mjs");
const warn = (msg) => process.stderr.write(`secretmask: ${msg}\n`);
const deny = (reason) => ({ decision: "deny", reason });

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
      const result = runtime.handlePreToolUse(raw, runtime.toolInputOf(raw));
      if (result?.deny) return deny(result.deny);
      if (result) return { overwrite: result.input };
    } else if (mode === "post" && typeof raw.result === "string") {
      const result = runtime.handlePostToolUse(raw, raw.result, warn);
      if (result) return { overwriteResult: result.output };
    }
  } catch (err) {
    warn(`error: ${err?.message ?? err}`);
    if (
      mode === "pre" &&
      hasPlaceholderMarker(JSON.stringify(raw?.toolCall?.args ?? ""))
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
  // agy logs an empty output as invalid JSON. "{}" means no change.
  process.stdout.write(
    JSON.stringify((await respond(mode, await readStdin())) ?? {}),
  );
}

if (isEntry(import.meta.url)) await runHook(() => main(), "secretmask");
