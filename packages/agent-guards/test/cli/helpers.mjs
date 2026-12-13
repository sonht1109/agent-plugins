// Test helpers for the CLI: a temp HOME and stub tool CLIs on PATH.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const BIN = path.join(ROOT, "bin", "agent-guards.mjs");

// Each stub keeps its state in files, so that a second run sees the first one.
// STUB_FAIL makes a call fail when "<tool> <args>" contains its text.
const STUB = String.raw`
const fs = require("node:fs");
const path = require("node:path");
const tool = path.basename(process.argv[1]);
const args = process.argv.slice(2);
const line = [tool, ...args].join(" ");
const state = process.env.STUB_STATE;
fs.appendFileSync(path.join(state, "calls.log"), line + "\n");
const fail = process.env.STUB_FAIL;
if (fail && line.includes(fail)) {
  process.stderr.write("stub failure\n");
  process.exit(1);
}
const read = (name) => {
  try { return JSON.parse(fs.readFileSync(path.join(state, name), "utf8")); } catch { return []; }
};
const write = (name, value) => fs.writeFileSync(path.join(state, name), JSON.stringify(value));
const plain = args.filter((a) => !a.startsWith("-"));
if (tool === "claude") {
  const [, sub, a, b] = plain;
  if (sub === "marketplace" && a === "list") console.log(JSON.stringify(read("markets.json")));
  else if (sub === "marketplace" && a === "add") write("markets.json", [...read("markets.json"), { name: "agent-plugins", repo: b }]);
  else if (sub === "list") console.log(JSON.stringify(read("plugins.json")));
  else if (sub === "install") write("plugins.json", [...read("plugins.json"), { id: a, scope: "user" }]);
  else if (sub === "uninstall") write("plugins.json", read("plugins.json").filter((p) => p.id !== a));
  else if (sub === "enable") write("plugins.json", read("plugins.json").map((p) => (p.id === a ? { ...p, enabled: true } : p)));
}
if (tool === "pi") {
  const file = path.join(process.env.HOME, ".pi", "agent", "settings.json");
  let settings = {};
  try { settings = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
  const packages = settings.packages ?? [];
  if (plain[0] === "install") settings.packages = [...packages, plain[1]];
  if (plain[0] === "remove") settings.packages = packages.filter((p) => p !== plain[1]);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(settings, null, 2));
}
`;

/** Makes a temp HOME. `tools` are the stub CLIs to put on PATH. */
export function sandbox(tools = []) {
  const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "agent-guards-cli-"));
  const home = path.join(base, "home");
  const bin = path.join(base, "bin");
  const state = path.join(base, "state");
  const cwd = path.join(base, "project");
  for (const dir of [home, bin, state, cwd]) fs.mkdirSync(dir);
  for (const tool of tools) {
    const file = path.join(bin, tool);
    fs.writeFileSync(file, `#!${process.execPath}\n${STUB}`);
    fs.chmodSync(file, 0o755);
  }
  const env = {
    HOME: home,
    PATH: [bin, "/usr/bin", "/bin"].join(path.delimiter),
    STUB_STATE: state,
  };
  const calls = () => {
    try {
      return fs.readFileSync(path.join(state, "calls.log"), "utf8").trim().split("\n");
    } catch {
      return [];
    }
  };
  const run = (args, extra = {}) => {
    const r = spawnSync(process.execPath, [BIN, ...args], {
      cwd: extra.cwd ?? cwd,
      env: { ...env, ...extra.env },
      encoding: "utf8",
    });
    return { ...r, results: parseResults(r.stdout) };
  };
  const cleanup = () => fs.rmSync(base, { recursive: true, force: true });
  return { base, home, bin, cwd, env, run, calls, cleanup };
}

/** Parses "<tool> <status> <message>" lines into { tool: { status, message } }. */
function parseResults(stdout) {
  const out = {};
  for (const line of String(stdout ?? "").split("\n")) {
    const m = /^(claude|copilot|agy|opencode|pi)\s+(ok|skipped|failed)\s+(.*)$/.exec(line);
    if (m) out[m[1]] = { status: m[2], message: m[3] };
  }
  return out;
}

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}
