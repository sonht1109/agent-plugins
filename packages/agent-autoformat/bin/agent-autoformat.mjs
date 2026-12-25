#!/usr/bin/env node
// agent-autoformat CLI: set up and check the format hook for each agent tool.
import * as fs from "node:fs";
import { doctor } from "../cli/doctor.mjs";
import { runAction, TOOLS } from "../cli/install.mjs";
import { runUpdate } from "../cli/update.mjs";

const USAGE = `Usage:
  agent-autoformat install   <${TOOLS.join("|")}|all> [--project]
  agent-autoformat uninstall <${TOOLS.join("|")}|all> [--project]
  agent-autoformat update    [${TOOLS.join("|")}|all] [--skip-global]
  agent-autoformat doctor
  agent-autoformat --version

The hook formats the files that the agent edited, one time, when the agent
finishes. It uses the repo's own prettier and prettier config.

After installing codex, review and trust the hooks in /hooks.

--project is only for copilot: it writes .github/hooks/agent-autoformat.json in
the current folder (for VS Code).

update runs "npm i -g @sonht1109/agent-autoformat@latest", then updates the
copy of each tool (default: all). --skip-global does not run npm.`;

const printResult = (r) =>
  console.log(`${r.tool.padEnd(8)} ${r.status.padEnd(7)} ${r.message}`);

async function main(argv) {
  const flags = argv.filter((a) => a.startsWith("-"));
  const [cmd, target] = argv.filter((a) => !a.startsWith("-"));

  if (flags.includes("--version") || flags.includes("-v")) {
    const pkg = new URL("../package.json", import.meta.url);
    console.log(JSON.parse(fs.readFileSync(pkg, "utf8")).version);
    return 0;
  }
  if (flags.includes("--help") || flags.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  if (!cmd) {
    console.error(USAGE);
    return 1;
  }

  if (cmd === "install" || cmd === "uninstall") {
    if (!target || (target !== "all" && !TOOLS.includes(target))) {
      console.error(USAGE);
      return 1;
    }
    const results = await runAction(cmd, target, {
      project: flags.includes("--project"),
    });
    for (const r of results) printResult(r);
    return results.some((r) => r.status === "failed") ? 1 : 0;
  }

  if (cmd === "update") {
    if (target && target !== "all" && !TOOLS.includes(target)) {
      console.error(USAGE);
      return 1;
    }
    return runUpdate(target ?? "all", {
      skipGlobal: flags.includes("--skip-global"),
      onResult: printResult,
    });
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
