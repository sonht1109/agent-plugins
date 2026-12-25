#!/usr/bin/env node
// Command entry for the tools that run hooks in one process (OpenCode, Pi).
// Usage: command.mjs record | flush | commit   (hook JSON on stdin)
import { isEntry, runHook } from "./common.mjs";
import { runMode } from "./cli.mjs";

if (isEntry(import.meta.url))
  await runHook(() => runMode(process.argv[2]), "agent-autoformat");
