#!/usr/bin/env node
// agy (Antigravity CLI) hook adapter for agent-autoformat.
// Usage: format-edits.mjs record | flush | commit   (hook JSON on stdin)
// agy logs an empty output as invalid JSON, and an unknown key makes it invalid.
// Thus the message goes to stderr and the output is "{}".
import { isEntry, runHook } from "../common.mjs";
import { runMode } from "../cli.mjs";

export const main = async (mode = process.argv[2]) => {
  await runMode(mode, { json: false });
  process.stdout.write("{}");
};

if (isEntry(import.meta.url)) await runHook(() => main(), "agent-autoformat");
