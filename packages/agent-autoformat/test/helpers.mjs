// Test helpers: temporary git repos with a fake prettier, and a CLI sandbox.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
export const BIN = path.join(ROOT, "bin", "agent-autoformat.mjs");
export const VERSION = JSON.parse(
  fs.readFileSync(path.join(ROOT, "package.json"), "utf8"),
).version;
export const PKG = "@sonht1109/agent-autoformat";

const GIT_ENV = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@t",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@t",
};

export function git(dir, args, env = {}) {
  const r = spawnSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...GIT_ENV, ...env },
  });
  return r;
}

// The fake prettier is a library that changes double quotes to single quotes.
// Version 2 formats sync and accepts only one ignore path. Version 3 formats async.
const FAKE_PRETTIER = String.raw`
const fs = require('fs');
const path = require('path');
const { version } = require('./package.json');
const isOld = version.startsWith('2');
const log = (line) => fs.appendFileSync(process.env.PRETTIER_LOG, line + '\n');
log('load');

function format(text, { filepath }) {
  log('format ' + process.cwd() + ' ' + filepath);
  console.log('a plugin can print');
  if (filepath.endsWith('.sql')) throw new Error('No parser could be inferred for file: ' + filepath);
  if (text.includes('BROKEN')) throw new SyntaxError('bad code');
  return text.replace(/"/g, "'");
}

module.exports = {
  version,
  async getFileInfo(file, { ignorePath }) {
    if (isOld === Array.isArray(ignorePath)) throw new Error('bad ignorePath');
    const ignored = [ignorePath].flat().some((list) => {
      return fs.existsSync(list) && fs.readFileSync(list, 'utf8').split('\n').includes(path.basename(file));
    });
    return { ignored };
  },
  resolveConfig: async () => ({}),
  format: isOld ? format : async (...args) => format(...args),
};
`;

/** Makes a git repo with a prettier config and a fake prettier. */
export function makeRepo(dir, major = 3) {
  fs.mkdirSync(path.join(dir, "node_modules/prettier"), { recursive: true });
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  git(dir, ["init", "-q"]);
  fs.writeFileSync(path.join(dir, ".gitignore"), "node_modules\n");
  fs.writeFileSync(
    path.join(dir, "node_modules/prettier/package.json"),
    JSON.stringify({ version: `${major}.0.0`, main: "./fake.js" }),
  );
  fs.writeFileSync(
    path.join(dir, "node_modules/prettier/fake.js"),
    FAKE_PRETTIER,
  );
  fs.writeFileSync(path.join(dir, ".prettierignore"), "ignored.js\n");
  fs.writeFileSync(path.join(dir, "src/clean.js"), "a = 'x'\n");
  fs.writeFileSync(path.join(dir, "src/dirty.js"), 'a = "x"\n');
  fs.writeFileSync(path.join(dir, "src/query.sql"), 'select "x"\n');
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "init"]);
  return dir;
}

/** Runs one adapter mode with a hook payload on stdin. */
export function runHook(adapter, mode, payload, env) {
  return spawnSync(
    process.execPath,
    [path.join(ROOT, "adapters", adapter, "format-edits.mjs"), mode],
    {
      input: JSON.stringify(payload),
      env: { ...process.env, ...env },
      encoding: "utf8",
    },
  );
}

/** Makes a temp folder. */
export function tempDir(prefix = "agent-autoformat-") {
  return fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), prefix));
}

// Each stub keeps its state in files, so that a second run sees the first one.
const STUB = String.raw`
const fs = require("node:fs");
const path = require("node:path");
const tool = path.basename(process.argv[1]);
const args = process.argv.slice(2);
const line = [tool, ...args].join(" ");
const state = process.env.STUB_STATE;
fs.appendFileSync(path.join(state, "calls.log"), line + "\n");
const read = (name) => {
  try { return JSON.parse(fs.readFileSync(path.join(state, name), "utf8")); } catch { return []; }
};
const write = (name, value) => fs.writeFileSync(path.join(state, name), JSON.stringify(value));
const plain = args.filter((a) => !a.startsWith("-"));
const PKG = "@sonht1109/agent-autoformat";
const writePackage = (dir, version) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: PKG, version }));
};
if (tool === "claude") {
  const [, sub, a, b] = plain;
  if (sub === "marketplace" && a === "list") console.log(JSON.stringify(read("markets.json")));
  else if (sub === "marketplace" && a === "add") write("markets.json", [...read("markets.json"), { name: "agent-plugins", repo: b }]);
  else if (sub === "list") console.log(JSON.stringify(read("plugins.json")));
  else if (sub === "install") write("plugins.json", [...read("plugins.json"), { id: a, scope: "user", version: "0.0.1", enabled: true }]);
  else if (sub === "update") write("plugins.json", read("plugins.json").map((p) => (p.id === a ? { ...p, version: process.env.STUB_VERSION } : p)));
  else if (sub === "uninstall") write("plugins.json", read("plugins.json").filter((p) => p.id !== a));
}
if (tool === "pi") {
  const file = path.join(process.env.HOME, ".pi", "agent", "settings.json");
  let settings = {};
  try { settings = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
  const packages = settings.packages ?? [];
  const copy = path.join(path.dirname(file), "npm", "node_modules", PKG);
  if (plain[0] === "install") settings.packages = [...packages, plain[1]];
  if (plain[0] === "install") writePackage(copy, "0.0.1");
  if (plain[0] === "update") writePackage(copy, process.env.STUB_VERSION);
  if (plain[0] === "remove") settings.packages = packages.filter((p) => p !== plain[1]);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(settings, null, 2));
}
if (tool === "npm") {
  const global = path.join(process.env.STUB_NPM_ROOT, PKG);
  if (plain[0] === "root") console.log(process.env.STUB_NPM_ROOT);
  if (plain[0] === "i") writePackage(global, process.env.STUB_VERSION);
}
if (tool === "opencode" && plain[0] === "plugin" && plain[1] === "update") {
  const key = plain[2] === PKG ? PKG + "@latest" : plain[2];
  const dir = path.join(process.env.HOME, ".cache", "opencode", "npm", key);
  writePackage(path.join(dir, String(Date.now()), "node_modules", PKG), process.env.STUB_VERSION);
}
`;

/** Makes a temp HOME with stub tool CLIs on PATH. */
export function sandbox(tools = []) {
  const base = tempDir("agent-autoformat-cli-");
  const home = path.join(base, "home");
  const bin = path.join(base, "bin");
  const state = path.join(base, "state");
  const cwd = path.join(base, "project");
  const npmRoot = path.join(base, "global");
  for (const dir of [home, bin, state, cwd, npmRoot]) fs.mkdirSync(dir);
  for (const tool of tools) {
    const file = path.join(bin, tool);
    fs.writeFileSync(file, `#!${process.execPath}\n${STUB}`);
    fs.chmodSync(file, 0o755);
  }
  const env = {
    HOME: home,
    PATH: [bin, "/usr/bin", "/bin"].join(path.delimiter),
    STUB_STATE: state,
    STUB_VERSION: VERSION,
    STUB_NPM_ROOT: npmRoot,
  };
  const calls = () => {
    try {
      return fs
        .readFileSync(path.join(state, "calls.log"), "utf8")
        .trim()
        .split("\n");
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
  return { base, home, bin, cwd, npmRoot, env, run, calls, cleanup };
}

function parseResults(stdout) {
  const out = {};
  for (const line of String(stdout ?? "").split("\n")) {
    const m =
      /^(npm|claude|codex|copilot|agy|opencode|pi)\s+(ok|skipped|failed)\s+(.*)$/.exec(
        line,
      );
    if (m) out[m[1]] = { status: m[2], message: m[3] };
  }
  return out;
}

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}
