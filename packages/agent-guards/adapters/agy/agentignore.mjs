#!/usr/bin/env node
// Compatibility for pre-0.5 hook registrations until the user refreshes them.
import { isEntry, readStdin, runHook } from "../common.mjs";

if (isEntry(import.meta.url)) {
  await runHook(async () => {
    await readStdin();
    process.stderr.write("agent-guards: AgentIgnore retired. File rules are no longer enforced. Run agent-guards update.\n");
    process.stdout.write("{}");
  }, "agent-guards");
}
