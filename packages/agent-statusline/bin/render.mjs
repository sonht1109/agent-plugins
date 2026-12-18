#!/usr/bin/env node
// The statusLine command of Claude Code, agy, and GitHub Copilot CLI. It always exits 0.
// The first argument is the tool: "claude" (default), "agy", "copilot", or "codex" (snapshot preview).
// The tool starts this file for each update, so start time is important.
import module from "node:module";

// The compile cache makes the next start faster. Node 20 does not have it.
try {
  module.enableCompileCache?.();
} catch {
  // Run without the cache.
}

const { statusline } = await import("../core/statusline.mjs");

let text = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) text += chunk;
process.stdout.write(`${await statusline(text, { source: process.argv[2] })}\n`);
