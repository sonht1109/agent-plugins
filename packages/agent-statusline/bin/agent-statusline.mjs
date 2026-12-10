#!/usr/bin/env node
// agent-statusline CLI: set up and check the statusline.
import * as fs from "node:fs";
import { doctor } from "../cli/doctor.mjs";
import { init } from "../cli/init.mjs";
import { runAction, TOOLS } from "../cli/install.mjs";
import { sampleInput } from "../cli/sample.mjs";
import { statusline } from "../core/statusline.mjs";

const USAGE = `Usage:
  agent-statusline init [--preset <name>] [--from-pi [file]] [--force]
  agent-statusline install   <${TOOLS.join("|")}|all> [--force]
  agent-statusline uninstall <${TOOLS.join("|")}|all>
  agent-statusline preview [--input <file.json>]
  agent-statusline doctor
  agent-statusline --version

init      Create the config file. --from-pi copies your pi-footer config.
install   Set statusLine in the Claude Code settings. --force replaces another
          statusLine and saves it, so uninstall can put it back.
preview   Show the statusline for sample data in the current folder.`;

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
  const { words, flags } = parseArgs(argv, ["preset", "from-pi", "input"]);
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
      fromPi: Boolean(flags["from-pi"]),
      piFile: typeof flags["from-pi"] === "string" ? flags["from-pi"] : undefined,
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
    for (const r of results) console.log(`${r.tool.padEnd(8)} ${r.status.padEnd(7)} ${r.message}`);
    return results.some((r) => r.status === "failed") ? 1 : 0;
  }

  if (cmd === "preview") {
    let text;
    if (typeof flags.input === "string") {
      try {
        text = fs.readFileSync(flags.input, "utf8");
      } catch (err) {
        console.error(`cannot read ${flags.input}: ${err.code ?? err.message}`);
        return 1;
      }
    } else {
      text = JSON.stringify(sampleInput());
    }
    // Without a terminal on stdout, statusline() finds the width itself.
    const options = process.stdout.columns ? { width: process.stdout.columns } : {};
    console.log(await statusline(text, options));
    return 0;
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
