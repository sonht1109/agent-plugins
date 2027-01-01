#!/usr/bin/env node
import { isEntry, readStdin, runHook } from "../common.mjs";
import { MASKED_SECRETS_RULE } from "../../core/rule.mjs";
import { hasPlaceholderMarker } from "../../core/secretmask/prefix.mjs";

const deny = (permissionDecisionReason) => ({
  hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason },
});
const warn = (message) => process.stderr.write(`agent-guards: ${message}\n`);

async function before(raw) {
  let restored;
  try {
    const { handlePreToolUse } = await import("../../core/secretmask/hook.mjs");
    restored = handlePreToolUse(raw, raw.tool_input, warn);
    if (restored?.deny) return deny(restored.deny);
  } catch {
    if (hasPlaceholderMarker(JSON.stringify(raw.tool_input)))
      return deny("secretmask could not restore placeholders");
    return null;
  }

  if (!restored) return null;
  return {
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput: restored.input },
  };
}

export async function respond(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  switch (raw?.hook_event_name) {
    case "SessionStart":
      return { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: MASKED_SECRETS_RULE } };
    case "PreToolUse":
      return before(raw);
    case "PostToolUse": {
      const { handlePostToolUse } = await import("../../core/secretmask/hook.mjs");
      const result = handlePostToolUse(raw, raw.tool_response, warn);
      if (!result) return null;
      // Only a block keeps the original output out of nested code-mode calls.
      // With continue:false, Codex 0.180.0 resolves them with the raw result.
      const reason = typeof result.output === "string" ? result.output : JSON.stringify(result.output);
      return { decision: "block", reason };
    }
    default:
      return null;
  }
}

if (isEntry(import.meta.url)) {
  await runHook(async () => {
    const out = await respond(await readStdin());
    if (out) process.stdout.write(JSON.stringify(out));
  }, "agent-guards");
}
