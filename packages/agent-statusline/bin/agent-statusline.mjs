#!/usr/bin/env node
// agent-statusline CLI: set up and check the statusline.
import * as fs from "node:fs";
import { doctor } from "../cli/doctor.mjs";
import { init } from "../cli/init.mjs";
import { runAction, TOOLS } from "../cli/install.mjs";
import { runPreview } from "../cli/preview.mjs";
import { runUpdate } from "../cli/update.mjs";

const USAGE = `Usage:
  agent-statusline init [--preset <name>] [--force]
  agent-statusline install   <${TOOLS.join("|")}|all> [--force]
  agent-statusline uninstall <${TOOLS.join("|")}|all>
  agent-statusline update    [${TOOLS.join("|")}|all] [--skip-global]
  agent-statusline preview [codex] [--input <file.json>]
  agent-statusline config
  agent-statusline doctor
  agent-statusline --version

init      Create the config file from a preset (default: default).
install   Add the statusline to a tool:
            claude    statusLine in ~/.claude/settings.json
            codex     an MCP footer provider (select Agent Statusline in /statusline)
            agy       statusLine in ~/.gemini/antigravity-cli/settings.json
            copilot   statusLine in ~/.copilot/settings.json (GitHub Copilot CLI)
            pi        a pi package (it replaces the pi footer)
            opencode  a TUI plugin in ~/.config/opencode/cli.json
          For claude, agy, and copilot, --force replaces another statusLine and saves it,
          so uninstall can put it back.
update    Run "npm i -g @sonht1109/agent-statusline@latest", then update the
          copy of each tool (default: all). --skip-global does not run npm.
preview   Show the statusline for sample data in the current folder.
config    Edit the config in a terminal UI, with a live preview. Needs an
          interactive terminal.`;

const printResult = (r) => console.log(`${r.tool.padEnd(8)} ${r.status.padEnd(7)} ${r.message}`);

/** Split argv into words and flags. A flag in `withValue` takes the next word, if any. */
function parseArgs(argv, withValue) {
  const words = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("-")) {
      words.push(arg);
      continue;
    }
    const name = arg.replace(/^-+/, "");
    const next = argv[i + 1];
    if (withValue.includes(name) && next !== undefined && !next.startsWith("-")) {
      flags[name] = next;
      i += 1;
    } else {
      flags[name] = true;
    }
  }
  return { words, flags };
}

async function main(argv) {
  const { words, flags } = parseArgs(argv, ["preset", "input"]);
  const [cmd, target] = words;

  if (flags.version || flags.v) {
    const pkg = new URL("../package.json", import.meta.url);
    console.log(JSON.parse(fs.readFileSync(pkg, "utf8")).version);
    return 0;
  }
  if (flags.help || flags.h) {
    console.log(USAGE);
    return 0;
  }

  if (cmd === "init") {
    const r = init({
      preset: typeof flags.preset === "string" ? flags.preset : undefined,
      force: Boolean(flags.force),
    });
    console.log(`${r.status.padEnd(7)} ${r.file} (${r.message})`);
    return r.status === "failed" ? 1 : 0;
  }

  if (cmd === "install" || cmd === "uninstall") {
    if (!target || (target !== "all" && !TOOLS.includes(target))) {
      console.error(USAGE);
      return 1;
    }
    const results = runAction(cmd, target, { force: Boolean(flags.force) });
    for (const r of results) printResult(r);
    return results.some((r) => r.status === "failed") ? 1 : 0;
  }

  if (cmd === "update") {
    if (target && target !== "all" && !TOOLS.includes(target)) {
      console.error(USAGE);
      return 1;
    }
    // --changed is set by an older CLI that ran "npm i -g" and then started this one.
    return runUpdate(target ?? "all", {
      skipGlobal: Boolean(flags["skip-global"]),
      changed: Boolean(flags.changed),
      onResult: printResult,
    });
  }

  if (cmd === "preview") {
    const width = process.stdout.columns;
    if (target && target !== "codex") {
      console.error(USAGE);
      return 1;
    }
    const r = await runPreview({
      source: target,
      inputFile: typeof flags.input === "string" ? flags.input : undefined,
      width,
    });
    if (r.error) console.error(r.error);
    else console.log(r.text);
    return r.code;
  }

  if (cmd === "config") {
    // Load the UI only for this command, so the other commands start fast.
    const { runConfig } = await import("../cli/config.mjs");
    return runConfig();
  }

  if (cmd === "doctor") {
    const { lines, warnings } = doctor();
    console.log(lines.join("\n"));
    if (warnings.length) {
      console.log("\nWarnings");
      for (const w of warnings) console.log(`  - ${w}`);
    }
    return 0;
  }

  console.error(USAGE);
  return 1;
}

process.exitCode = await main(process.argv.slice(2));
