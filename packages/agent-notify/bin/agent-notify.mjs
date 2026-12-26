#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { runAction, tools } from "../cli/install.mjs";
import { runUpdate, updateUsage } from "../cli/update.mjs";
import { configPath, loadConfig } from "../core/config.mjs";
import { render } from "../core/format.mjs";
import { send } from "../core/telegram.mjs";

const [, , action, ...args] = process.argv;
const [tool] = args;
const help = [action, ...args].some((arg) => ["--help", "-h"].includes(arg));
const testArgs = action === "test" ? args : action === "send" && tool === "test" ? args.slice(1) : null;
const longTest = testArgs?.length === 1 && testArgs[0] === "--long";
const sendTest = testArgs?.length === 0 || longTest;
const file = configPath();

function longExample() {
  const rows = Array.from({ length: 120 }, (_, i) =>
    `sample-${String(i + 1).padStart(3, "0")}  Render notification  ✓  OK`);
  return [
    "**Pagination test** · Sample data only",
    "Check that the numbered lines continue across two messages.",
    "```", ...rows, "```",
    "**End of test**",
  ].join("\n");
}

function init() {
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const example = new URL("../examples/config.json.example", import.meta.url);
    writeFileSync(file, readFileSync(example), { flag: "wx", mode: 0o600 });
  }
  console.log(`Configure botToken and at least one of chatId or channelId in ${file}`);
}

try {
  if (action === "init") init();
  else if (action === "update" && !help) process.exitCode = runUpdate(args);
  else if (action === "doctor" || sendTest) {
    console.log(file);
    const config = loadConfig();
    const destinations = config.targets?.map(({ name }) => name).join(", ");
    if (!config.events.length) {
      console.log("Notifications disabled");
      if (sendTest) process.exitCode = 1;
    } else if (action === "doctor") {
      console.log("Resolved destinations", destinations);
      console.log("Configured events", config.events.join(", "));
      console.log("Message format", config.format === undefined ? "default" : "custom");
      if (config.icons) console.log("Custom icons", Object.keys(config.icons).join(", "));
    } else {
      await send(config, render({
        kind: "test", source: "Test message", cwd: process.cwd(),
        message: longTest ? longExample() : undefined,
      }, config));
      console.log("Test sent to", destinations);
    }
  } else if (["install", "uninstall"].includes(action) && (tools.includes(tool) || tool === "all")) {
    if (action === "install") init();
    process.exitCode = runAction(action, tool);
  } else {
    console.log(`agent-notify init | doctor
agent-notify send test [--long]    Send a Telegram test message (alias: agent-notify test)
agent-notify install|uninstall <${tools.join("|")}|all>
${updateUsage}
  Update the global npm package and refresh installed integrations (default: all).
  Use --skip-global to refresh without running npm.`);
    if (action && !help) process.exitCode = 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
