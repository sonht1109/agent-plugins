import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { CLI, ROOT, tempDir } from "../helpers.mjs";

/** A temp HOME with its own Claude and XDG dirs. */
function sandbox() {
  const base = tempDir("agent-statusline-cli-");
  const env = {
    PATH: process.env.PATH,
    HOME: base,
    CLAUDE_CONFIG_DIR: path.join(base, ".claude"),
    XDG_CONFIG_HOME: path.join(base, ".config"),
    XDG_CACHE_HOME: path.join(base, ".cache"),
  };
  const settings = path.join(env.CLAUDE_CONFIG_DIR, "settings.json");
  const config = path.join(env.XDG_CONFIG_HOME, "agent-statusline", "config.json");
  const backup = path.join(env.XDG_CONFIG_HOME, "agent-statusline", "claude-statusline.backup.json");
  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { env, cwd: base, encoding: "utf8" });
  const writeSettings = (value) => {
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    fs.writeFileSync(settings, typeof value === "string" ? value : JSON.stringify(value, null, 2));
  };
  const readSettings = () => JSON.parse(fs.readFileSync(settings, "utf8"));
  return { base, env, settings, config, backup, cli, writeSettings, readSettings };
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
  s.writeSettings({ statusLine: { type: "command", command: 'node "/old/agent-statusline/bin/render.mjs"', padding: 2, refreshInterval: 5 } });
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

test("install: refused when the package runs from an npx cache", () => {
  const s = sandbox();
  const copy = path.join(s.base, "_npx", "abc", "node_modules", "@sonht1109", "agent-statusline");
  fs.cpSync(ROOT, copy, { recursive: true, filter: (src) => !src.includes(`${path.sep}test`) });
  const r = spawnSync(process.execPath, [path.join(copy, "bin", "agent-statusline.mjs"), "install", "claude"], {
    env: s.env,
    encoding: "utf8",
  });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /npx cache/);
  assert.equal(fs.existsSync(s.settings), false);
});

test("init: default preset, existing file, --preset, --from-pi", () => {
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

  const pi = path.join(s.base, "pi-footer.json");
  fs.writeFileSync(pi, '{"version":1,"lines":[[{"type":"model"}]]}');
  assert.equal(s.cli("init", "--from-pi", pi, "--force").status, 0);
  assert.equal(fs.readFileSync(s.config, "utf8"), '{"version":1,"lines":[[{"type":"model"}]]}\n');
  const missing = s.cli("init", "--from-pi", path.join(s.base, "none.json"), "--force");
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /not found/);
});
