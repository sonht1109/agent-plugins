#!/usr/bin/env node
// GitHub Copilot sessionStart adapter: adds the masked-secrets rule to the context.
// Copilot CLI reads the top-level additionalContext. VS Code reads hookSpecificOutput.
import { MASKED_SECRETS_RULE } from "../../core/rule.mjs";
import { isEntry, readStdin, runHook } from "../common.mjs";

export function respond() {
  return {
    additionalContext: MASKED_SECRETS_RULE,
    hookSpecificOutput: {
      hookEventName: "SessionStart",
      additionalContext: MASKED_SECRETS_RULE,
    },
  };
}

export async function main() {
  await readStdin();
  process.stdout.write(JSON.stringify(respond()));
}

if (isEntry(import.meta.url)) await runHook(() => main(), "session-start");
