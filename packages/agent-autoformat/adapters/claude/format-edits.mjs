#!/usr/bin/env node
// Claude Code hook adapter for agent-autoformat.
// Usage: format-edits.mjs record | flush | commit   (hook JSON on stdin)
import { isEntry, runHook } from "../common.mjs";
import { runMode } from "../cli.mjs";

export const main = (mode = process.argv[2]) => runMode(mode);

if (isEntry(import.meta.url)) await runHook(() => main(), "agent-autoformat");
