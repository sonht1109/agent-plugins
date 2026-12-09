#!/usr/bin/env node
// Claude Code SessionStart adapter: adds the masked-secrets rule to the context.
import { MASKED_SECRETS_RULE } from "../../core/rule.mjs";
import { isEntry, readStdin, runHook } from "../common.mjs";

export function respond() {
  return {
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
