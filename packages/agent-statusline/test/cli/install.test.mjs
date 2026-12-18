import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { CLI, ROOT, tempDir } from "../helpers.mjs";

const PKG = "@sonht1109/agent-statusline";
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;

/** A temp HOME with its own Claude and XDG dirs, and fake agy, pi, opencode, and npm commands. */
function sandbox() {
  const base = tempDir("agent-statusline-cli-");
  const bin = path.join(base, "bin");
  fs.mkdirSync(bin);
  // The fake pi and npm write their arguments to pi.log and npm.log. PI_FAIL and NPM_FAIL make them fail.
  // "pi update" installs 9.9.9. "npm i -g" installs NPM_VERSION, else the version of this package.
  const piCopy = path.join(base, ".pi", "agent", "npm", "node_modules", PKG);
  fs.writeFileSync(
    path.join(bin, "pi"),
    `#!/bin/sh
echo "$@" >> "${path.join(base, "pi.log")}"
[ -n "$PI_FAIL" ] && { echo "pi failure" >&2; exit 1; }
[ "$1" = update ] && mkdir -p "${piCopy}" && echo '{"version":"9.9.9"}' > "${piCopy}/package.json"
exit 0
`,
    { mode: 0o755 },
  );
  const npmCopy = path.join(base, "global", PKG);
  fs.writeFileSync(
    path.join(bin, "npm"),
    `#!/bin/sh
echo "$@" >> "${path.join(base, "npm.log")}"
[ -n "$NPM_FAIL" ] && { echo "npm failure" >&2; exit 1; }
[ "$1" = root ] && echo "${path.join(base, "global")}"
[ "$1" = i ] && mkdir -p "${npmCopy}" && echo "{\\"version\\":\\"${"$"}{NPM_VERSION:-${VERSION}}\\"}" > "${npmCopy}/package.json"
exit 0
`,
    { mode: 0o755 },
  );
  for (const name of ["agy", "opencode"]) fs.writeFileSync(path.join(bin, name), "#!/bin/sh\n", { mode: 0o755 });
  const env = {
    PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    HOME: base,
    PI_CODING_AGENT_DIR: path.join(base, ".pi", "agent"),
    CLAUDE_CONFIG_DIR: path.join(base, ".claude"),
    XDG_CONFIG_HOME: path.join(base, ".config"),
    XDG_CACHE_HOME: path.join(base, ".cache"),
  };
  const settings = path.join(env.CLAUDE_CONFIG_DIR, "settings.json");
  const config = path.join(env.XDG_CONFIG_HOME, "agent-statusline", "config.json");
  const backup = path.join(env.XDG_CONFIG_HOME, "agent-statusline", "claude-statusline.backup.json");
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { env, cwd: base, encoding: "utf8" });
  const update = (more = {}, bin = CLI, ...args) =>
    spawnSync(process.execPath, [bin, "update", ...args], { env: { ...env, ...more }, cwd: base, encoding: "utf8" });
  const writeSettings = (value) => {
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    fs.writeFileSync(settings, typeof value === "string" ? value : JSON.stringify(value, null, 2));
  };
  const readSettings = () => JSON.parse(fs.readFileSync(settings, "utf8"));
  return { base, env, settings, config, backup, cli, update, writeSettings, readSettings };
}

const OTHER = { type: "command", command: "node ~/.claude/statusline.js", padding: 0 };
const isOurs = (entry) => /agent-statusline[\\/]bin[\\/]render\.mjs/.test(entry?.command ?? "");

test("install: new settings file, config file created, and a second run changes nothing", () => {
  const s = sandbox();
  const first = s.cli("install", "claude");
  assert.equal(first.status, 0, first.stdout + first.stderr);
  const entry = s.readSettings().statusLine;
  assert.ok(isOurs(entry));
  assert.equal(entry.command, `node "${path.join(ROOT, "bin", "render.mjs")}"`);
  assert.equal(entry.padding, 0);
  assert.ok(fs.existsSync(s.config));

  const before = fs.readFileSync(s.settings, "utf8");
  const second = s.cli("install", "claude");
  assert.equal(second.status, 0);
  assert.match(second.stdout, /already set/);
  assert.equal(fs.readFileSync(s.settings, "utf8"), before);
});

test("install: another statusLine needs --force, the backup is saved, other keys keep their order", () => {
  const s = sandbox();
  s.writeSettings({ a: 1, statusLine: OTHER, z: 2 });
  const before = fs.readFileSync(s.settings, "utf8");

  const refused = s.cli("install", "claude");
  assert.equal(refused.status, 1);
  assert.match(refused.stdout, /--force/);
  assert.equal(fs.readFileSync(s.settings, "utf8"), before);

  const forced = s.cli("install", "claude", "--force");
  assert.equal(forced.status, 0, forced.stdout);
  const after = s.readSettings();
  assert.deepEqual(Object.keys(after), ["a", "statusLine", "z"]);
  assert.ok(isOurs(after.statusLine));
  assert.deepEqual(JSON.parse(fs.readFileSync(s.backup, "utf8")).statusLine, OTHER);

  const removed = s.cli("uninstall", "claude");
  assert.equal(removed.status, 0);
  assert.match(removed.stdout, /restored/);
  assert.deepEqual(s.readSettings(), { a: 1, statusLine: OTHER, z: 2 });
  assert.equal(fs.existsSync(s.backup), false);
});

test("install: our entry keeps the user's own fields", () => {
  const s = sandbox();
  s.writeSettings({
    statusLine: {
      type: "command",
      command: 'node "/old/agent-statusline/bin/render.mjs"',
      padding: 2,
      refreshInterval: 5,
    },
  });
  assert.equal(s.cli("install", "claude").status, 0);
  const entry = s.readSettings().statusLine;
  assert.equal(entry.padding, 2);
  assert.equal(entry.refreshInterval, 5);
  assert.ok(entry.command.includes(ROOT));
});

test("install: a bad settings file is not changed", () => {
  const s = sandbox();
  s.writeSettings("{ nope");
  const r = s.cli("install", "claude");
  assert.equal(r.status, 1);
  assert.match(r.stdout, /not valid JSON.*Nothing changed/);
  assert.equal(fs.readFileSync(s.settings, "utf8"), "{ nope");
});

test("install: a symlinked settings file stays a symlink", () => {
  const s = sandbox();
  const real = path.join(s.base, "dotfiles", "settings.json");
  fs.mkdirSync(path.dirname(real), { recursive: true });
  fs.writeFileSync(real, "{}");
  fs.mkdirSync(path.dirname(s.settings), { recursive: true });
  fs.symlinkSync(real, s.settings);
  assert.equal(s.cli("install", "claude").status, 0);
  assert.ok(fs.lstatSync(s.settings).isSymbolicLink());
  assert.ok(isOurs(JSON.parse(fs.readFileSync(real, "utf8")).statusLine));
});

test("uninstall: removes only our entry when there is no backup", () => {
  const s = sandbox();
  s.writeSettings({ statusLine: OTHER });
  const other = s.cli("uninstall", "claude");
  assert.equal(other.status, 0);
  assert.match(other.stdout, /not from agent-statusline/);
  assert.deepEqual(s.readSettings(), { statusLine: OTHER });

  s.writeSettings({ a: 1 });
  assert.equal(s.cli("install", "claude").status, 0);
  assert.equal(s.cli("uninstall", "claude").status, 0);
  assert.deepEqual(s.readSettings(), { a: 1 });
  assert.match(s.cli("uninstall", "claude").stdout, /not installed/);
});

/** Copies the package files into <dir>/@sonht1109/agent-statusline. Returns its CLI. */
function copyPackage(dir) {
  const copy = path.join(dir, PKG);
  fs.cpSync(ROOT, copy, { recursive: true, filter: (src) => !src.includes(`${path.sep}test`) });
  return path.join(copy, "bin", "agent-statusline.mjs");
}

/** Parses "<tool> <status> <message>" lines into { tool: { status, message } }. */
function results(stdout) {
  const out = {};
  for (const line of stdout.split("\n")) {
    const m = /^(\w+)\s+(ok|skipped|failed)\s+(.*)$/.exec(line);
    if (m) out[m[1]] = { status: m[2], message: m[3] };
  }
  return out;
}

test("install and update: refused when the package runs from an npx cache", () => {
  const s = sandbox();
  const bin = copyPackage(path.join(s.base, "_npx", "abc", "node_modules"));
  const r = spawnSync(process.execPath, [bin, "install", "claude"], { env: s.env, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /npx cache/);
  assert.equal(fs.existsSync(s.settings), false);

  const update = s.update({}, bin);
  assert.equal(update.status, 1);
  assert.match(update.stdout, /^npm\s+failed\s+the CLI runs from an npx cache/);
  assert.equal(fs.existsSync(path.join(s.base, "npm.log")), false);
});

test("init: default preset, existing file, --preset", () => {
  const s = sandbox();
  const made = s.cli("init");
  assert.equal(made.status, 0);
  assert.equal(JSON.parse(fs.readFileSync(s.config, "utf8")).preset, "default");
  assert.match(s.cli("init").stdout, /^exists/);

  assert.equal(s.cli("init", "--preset", "powerline", "--force").status, 0);
  assert.equal(JSON.parse(fs.readFileSync(s.config, "utf8")).preset, "powerline");
  const unknown = s.cli("init", "--preset", "nope", "--force");
  assert.equal(unknown.status, 1);
  assert.match(unknown.stdout, /unknown preset/);
});

const posixOnly = { skip: process.platform === "win32" && "the fake commands are shell scripts" };

function writeJsonFile(file, value, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value), mode === undefined ? undefined : { mode });
}

test("install agy: the agy command goes in the agy settings, with its mode; uninstall removes it", posixOnly, () => {
  const s = sandbox();
  const file = path.join(s.base, ".gemini", "antigravity-cli", "settings.json");
  writeJsonFile(file, { model: "x" }, 0o600);
  const r = s.cli("install", "agy");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const settings = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(settings.model, "x");
  assert.equal(settings.statusLine.command, `node "${path.join(ROOT, "bin", "render.mjs")}" agy`);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(s.cli("uninstall", "agy").status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { model: "x" });
});

test(
  "install copilot: the copilot command goes in $COPILOT_HOME/settings.json; uninstall puts the old one back",
  posixOnly,
  () => {
    const s = sandbox();
    const home = path.join(s.base, "copilot-home");
    const env = { ...s.env, COPILOT_HOME: home };
    const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { env, cwd: s.base, encoding: "utf8" });
    const file = path.join(home, "settings.json");
    writeJsonFile(file, { model: "claude-opus-5.5", statusLine: OTHER });

    const refused = cli("install", "copilot");
    assert.equal(refused.status, 1, refused.stdout);
    assert.match(refused.stdout, /already set/);

    const r = cli("install", "copilot", "--force");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const settings = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(settings.model, "claude-opus-5.5");
    assert.equal(settings.statusLine.command, `node "${path.join(ROOT, "bin", "render.mjs")}" copilot`);
    assert.match(cli("doctor").stdout, /copilot +\S+settings\.json: ok, version /);

    assert.equal(cli("uninstall", "copilot").status, 0);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { model: "claude-opus-5.5", statusLine: OTHER });
  },
);

test("install pi: pi install gets the package folder, and pi-footer gives a warning", posixOnly, () => {
  const s = sandbox();
  const file = path.join(s.env.PI_CODING_AGENT_DIR, "settings.json");
  const log = path.join(s.base, "pi.log");
  writeJsonFile(file, { packages: ["npm:pi-footer"] });
  const r = s.cli("install", "pi");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /pi-footer is also installed/);
  assert.equal(fs.readFileSync(log, "utf8"), `install ${ROOT}\n`);

  // pi keeps a local path relative to its settings folder.
  writeJsonFile(file, { packages: [path.relative(path.dirname(file), ROOT)] });
  assert.match(s.cli("install", "pi").stdout, /already installed/);
  assert.equal(s.cli("uninstall", "pi").status, 0);
  assert.equal(fs.readFileSync(log, "utf8").split("\n")[1], `remove ${ROOT}`);
});

test("install opencode: the folder is added to cli.json one time; uninstall removes only ours", posixOnly, () => {
  const s = sandbox();
  const file = path.join(s.env.XDG_CONFIG_HOME, "opencode", "cli.json");
  writeJsonFile(file, { plugins: ["other-plugin"], theme: "x" });
  assert.equal(s.cli("install", "opencode").status, 0);
  assert.match(s.cli("install", "opencode").stdout, /already/);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { plugins: ["other-plugin", ROOT], theme: "x" });
  assert.equal(s.cli("uninstall", "opencode").status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { plugins: ["other-plugin"], theme: "x" });
});

test("update: npm first, then each installed tool; a failed step does not stop the others", posixOnly, () => {
  const s = sandbox();
  writeJsonFile(path.join(s.env.PI_CODING_AGENT_DIR, "settings.json"), { packages: [`npm:${PKG}`] });
  writeJsonFile(path.join(s.env.PI_CODING_AGENT_DIR, "npm", "node_modules", PKG, "package.json"), { version: "0.0.1" });
  writeJsonFile(path.join(s.env.XDG_CONFIG_HOME, "opencode", "cli.json"), { plugins: [ROOT] });
  assert.equal(s.cli("install", "claude").status, 0);

  const r = s.update();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = results(r.stdout);
  assert.match(out.npm.message, new RegExp(`^installed ${VERSION}\\. This CLI runs from `));
  assert.deepEqual(out.claude, { status: "ok", message: `the statusLine runs ${ROOT} (${VERSION})` });
  assert.deepEqual(out.agy, { status: "skipped", message: "not installed" });
  assert.deepEqual(out.copilot, { status: "skipped", message: "not installed" });
  assert.deepEqual(out.pi, { status: "ok", message: "updated 0.0.1 -> 9.9.9. Restart pi" });
  assert.deepEqual(out.opencode, { status: "ok", message: `OpenCode loads ${ROOT} (${VERSION})` });
  assert.equal(fs.readFileSync(path.join(s.base, "npm.log"), "utf8"), `root -g\ni -g ${PKG}@latest\nroot -g\n`);
  assert.equal(fs.readFileSync(path.join(s.base, "pi.log"), "utf8"), `update --extension npm:${PKG}\n`);

  for (const [variable, tool, message] of [
    ["NPM_FAIL", "npm", /^npm i -g @sonht1109\/agent-statusline@latest failed: npm failure/],
    ["PI_FAIL", "pi", /^pi update failed: pi failure/],
  ]) {
    const failed = s.update({ [variable]: "1" });
    assert.equal(failed.status, 1, failed.stdout);
    const each = results(failed.stdout);
    assert.equal(each[tool].status, "failed");
    assert.match(each[tool].message, message);
    for (const other of ["npm", "claude", "pi", "opencode"].filter((t) => t !== tool))
      assert.equal(each[other].status, "ok", `${variable}, ${other}: ${failed.stdout}`);
  }
});

test("update: when npm updates the global copy that runs, the new copy updates the tools", posixOnly, () => {
  const s = sandbox();
  const bin = copyPackage(path.join(s.base, "global"));
  const copy = path.dirname(path.dirname(bin));
  writeJsonFile(path.join(s.env.XDG_CONFIG_HOME, "opencode", "cli.json"), { plugins: [copy] });
  const r = s.update({ NPM_VERSION: "9.9.9" }, bin, "opencode");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const lines = r.stdout.trim().split("\n");
  assert.equal(lines.length, 2, r.stdout);
  assert.match(lines[0], new RegExp(`^npm +ok +updated ${VERSION} -> 9\\.9\\.9$`));
  assert.equal(lines[1], `opencode ok      OpenCode loads ${copy} (9.9.9). Restart OpenCode`);
});

test("Codex MCP registration, update and removal respect other servers and CODEX_HOME", posixOnly, () => {
  const s = sandbox();
  s.env.CODEX_HOME = path.join(s.base, "custom codex");
  fs.mkdirSync(s.env.CODEX_HOME);
  const file = path.join(s.env.CODEX_HOME, "servers.json");
  const other = { name: "other", transport: { type: "streamable_http" } };
  fs.writeFileSync(file, JSON.stringify([other]));
  fs.writeFileSync(
    path.join(s.base, "bin", "codex"),
    `#!${process.execPath}
const fs = require("node:fs");
const file = process.env.CODEX_HOME + "/servers.json";
const servers = JSON.parse(fs.readFileSync(file));
const [cmd, action, name, ...opts] = process.argv.slice(2);
const env = {};
while (opts[0] === "--env") {
  opts.shift();
  const [key, val] = opts.shift().split("=");
  env[key] = val;
}
const [dash, command, ...args] = opts;
if (cmd !== "mcp") process.exit(1);
if (action === "list" && name === "--json") console.log(JSON.stringify(servers));
else if (action === "add" && dash === "--")
  fs.writeFileSync(file, JSON.stringify([...servers, {name, transport: {type: "stdio", command, args, env}}]));
else if (action === "remove") fs.writeFileSync(file, JSON.stringify(servers.filter(s => s.name !== name)));
else process.exit(1);
`,
    { mode: 0o755 },
  );
  assert.match(s.cli("install", "codex").stdout, /\/statusline/);
  assert.match(s.cli("install", "codex").stdout, /already/);
  const entries = () => JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(entries().length, 2);
  assert.equal(entries()[1].transport.env.AGENT_STATUSLINE_CONFIG, s.config);
  assert.deepEqual(entries()[1].transport.args, [path.join(ROOT, "adapters/codex/server.mjs")]);
  assert.match(s.cli("doctor").stdout, /codex +MCP provider registered/);
  assert.match(s.cli("update", "codex", "--skip-global").stdout, /Restart Codex/);
  assert.match(s.cli("preview", "codex").stdout, /openai\/gpt-5.5/);
  assert.equal(s.cli("uninstall", "codex").status, 0);
  assert.deepEqual(entries(), [other]);
  assert.match(s.cli("update", "codex", "--skip-global").stdout, /not installed/);

  const conflict = [{ ...other, name: "agent-statusline" }];
  fs.writeFileSync(file, JSON.stringify(conflict));
  assert.equal(s.cli("install", "codex", "--force").status, 1);
  assert.match(s.cli("uninstall", "codex").stdout, /skipped/);
  assert.deepEqual(entries(), conflict);
});
