#!/usr/bin/env node
// Codex runs matching handlers concurrently. Restore and check the actual input
// in one handler so a rewrite cannot race a separate file check.
import { isEntry, readStdin, runHook } from "../common.mjs";
import { MASKED_SECRETS_RULE } from "../../core/rule.mjs";
import { hasPlaceholderMarker } from "../../core/secretmask/prefix.mjs";

const deny = (permissionDecisionReason) => ({
  hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason },
});
const warn = (message) => process.stderr.write(`agent-guards: ${message}\n`);

async function before(raw) {
  let restored;
  if (hasPlaceholderMarker(JSON.stringify(raw.tool_input))) {
    try {
      const { handlePreToolUse } = await import("../../core/secretmask/hook.mjs");
      restored = handlePreToolUse(raw, raw.tool_input);
      if (restored?.deny) return deny(restored.deny);
    } catch {
      return deny("secretmask could not restore placeholders");
    }
  }

  const tool = raw.tool_name;
  const input = restored?.input ?? raw.tool_input;
  try {
    const { evaluate } = await import("../../core/agentignore/engine.mjs");
    // Codex sends the patch body in command. The engine reads patch headers from input.
    const args = tool === "apply_patch" ? { input: input?.command } : input;
    const decision = evaluate({ tool, input: args, cwd: raw.cwd });
    if (decision?.block) {
      // A restored path may itself contain a secret.
      return deny(restored ? "agentignore: the restored call touches a protected path" : decision.reason);
    }
  } catch {
    warn("agentignore check failed");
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
      // Codex replaces the completed tool's result with feedback. It has no updatedToolOutput.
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
