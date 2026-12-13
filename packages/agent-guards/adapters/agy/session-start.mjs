#!/usr/bin/env node
// agy (Antigravity CLI) SessionStart adapter: adds the masked-secrets rule as a
// system message.
import { MASKED_SECRETS_RULE } from "../../core/rule.mjs";
import { isEntry, readStdin, runHook } from "../common.mjs";

export function respond() {
  return {
    injectSteps: [{ systemMessage: { systemMessage: MASKED_SECRETS_RULE } }],
  };
}

export async function main() {
  await readStdin();
  process.stdout.write(JSON.stringify(respond()));
}

if (isEntry(import.meta.url)) await runHook(() => main(), "session-start");
