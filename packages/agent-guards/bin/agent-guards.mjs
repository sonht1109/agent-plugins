#!/usr/bin/env node
// agent-guards CLI: set up and check the guards for each agent tool.
import * as fs from "node:fs";
import { doctor, RETIREMENT_NOTICE } from "../cli/doctor.mjs";
import { init } from "../cli/init.mjs";
import { runAction, TOOLS } from "../cli/install.mjs";
import { runUpdate } from "../cli/update.mjs";

const USAGE = `Usage:
  agent-guards init
  agent-guards install   <${TOOLS.join("|")}|all> [--project]
  agent-guards uninstall <${TOOLS.join("|")}|all> [--project]
  agent-guards update    [${TOOLS.join("|")}|all] [--skip-global]
  agent-guards doctor
  agent-guards --version

SecretMask masks supported output. It does not restrict file access.
init creates the private config and master key. Command hooks can create the key on first use.
After installing codex, review and trust the three hooks in /hooks.

--project is only for copilot: it writes .github/hooks/agent-guards.json in the
current folder (for VS Code).

update runs "npm i -g @sonht1109/agent-guards@latest", then updates the copy
of each tool (default: all). --skip-global does not run npm.`;

const printResult = (r) => console.log(`${r.tool.padEnd(8)} ${r.status.padEnd(7)} ${r.message}`);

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

  if (cmd === "init") {
    let code = 0;
    for (const r of init()) {
      console.log(`${r.status.padEnd(7)} ${r.file}${r.error ? ` (${r.error})` : ""}`);
      if (r.status === "failed") code = 1;
    }
    return code;
  }

  if (cmd === "install" || cmd === "uninstall") {
    if (!target || (target !== "all" && !TOOLS.includes(target))) {
      console.error(USAGE);
      return 1;
    }
    if (cmd === "install") console.error(RETIREMENT_NOTICE);
    const results = await runAction(cmd, target, { project: flags.includes("--project") });
    for (const r of results) printResult(r);
    return results.some((r) => r.status === "failed") ? 1 : 0;
  }

  if (cmd === "update") {
    if (target && target !== "all" && !TOOLS.includes(target)) {
      console.error(USAGE);
      return 1;
    }
    console.error(RETIREMENT_NOTICE);
    return runUpdate(target ?? "all", { skipGlobal: flags.includes("--skip-global"), onResult: printResult });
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
