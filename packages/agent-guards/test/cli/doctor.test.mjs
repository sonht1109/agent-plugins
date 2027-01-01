// Run: node --test test/cli/doctor.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { afterEach, test } from "node:test";
import { ROOT, sandbox } from "./helpers.mjs";

const KEYWORD = "fixture-keyword-value-1234";
let box;
afterEach(() => box?.cleanup());

const git = (cwd, ...args) => {
  const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
};

/** A git repo with a project secretmask config. `setup` makes it tracked, ignored, or neither. */
function repoWithConfig(setup) {
  box = sandbox();
  git(box.cwd, "init", "-q");
  fs.writeFileSync(
    path.join(box.cwd, "secretmask.config.json"),
    JSON.stringify({
      enabled: true,
      patterns: { keywords: [{ value: KEYWORD, category: "TEST" }], exclude: [KEYWORD] },
    }),
  );
  setup(box.cwd);
  return box.run(["doctor"]);
}

for (const [name, setup, warning] of [
  ["tracked", (cwd) => git(cwd, "add", "secretmask.config.json"), /is tracked by git/],
  ["not ignored", () => {}, /is not ignored by git/],
  [
    "ignored",
    (cwd) => fs.writeFileSync(path.join(cwd, ".gitignore"), "secretmask.config.json\n"),
    null,
  ],
]) {
  test(`project config ${name}: ${warning ? "warns" : "no warning"}, and no keyword values`, () => {
    const r = repoWithConfig(setup);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /secretmask config: .*secretmask\.config\.json/);
    assert.match(r.stdout, /keywords: 1, regex: 0, exclude: 1/);
    if (warning) assert.match(r.stdout, warning);
    else assert.doesNotMatch(r.stdout, /leak its keywords/);
    assert.ok(!r.stdout.includes(KEYWORD) && !r.stderr.includes(KEYWORD));
  });
}

test("reports legacy files and key health without creating or disclosing a key", () => {
  box = sandbox();
  const key = path.join(box.home, ".local/share/agent-guards/master.key");
  const state = path.join(box.home, ".cache/agent-guards/secretmask");
  fs.mkdirSync(state, { recursive: true });
  const id = "a".repeat(32);
  for (const file of [id + ".json", id + ".v2." + id + ".json", "other.json"])
    fs.writeFileSync(path.join(state, file), "private-fixture");
  const report = box.run(["doctor"]).stdout;
  assert.match(report, /1 encrypted, 1 legacy/);
  assert.match(report, /Legacy plaintext/);
  assert.match(report, /do not match the current key/);
  assert.equal(fs.existsSync(key), false);
  assert.equal(box.run(["init"]).status, 0);
  const ready = box.run(["doctor"]).stdout;
  assert.match(ready, /master\.key \(ready\)/);
  assert.ok(!ready.includes(fs.readFileSync(key, "utf8").trim()));
  fs.writeFileSync(key, "private-fixture");
  const invalid = box.run(["doctor"]).stdout;
  assert.match(invalid, /invalid or inaccessible/);
  assert.doesNotMatch(invalid, /private-fixture/);
});

test("duplicate hook warnings only flag SecretMask", () => {
  box = sandbox(["claude"]);
  assert.equal(box.run(["install", "claude"]).status, 0);
  const settings = path.join(box.cwd, ".claude", "settings.json");
  fs.mkdirSync(path.dirname(settings));
  for (const [name, duplicate] of [["other", false], ["secretmask", true]]) {
    fs.writeFileSync(settings, JSON.stringify({ command: `node ${name}.mjs` }));
    assert.equal(box.run(["doctor"]).stdout.includes("SecretMask runs twice"), duplicate);
  }
});

test("shows the version and the state of each tool", () => {
  box = sandbox(["claude", "pi"]);
  fs.mkdirSync(path.join(box.home, ".copilot"));
  fs.mkdirSync(path.join(box.home, ".config", "opencode"), { recursive: true });
  fs.mkdirSync(path.join(box.home, ".gemini", "config"), { recursive: true });
  assert.equal(box.run(["install", "all"]).status, 0);
  const installed = box.run(["doctor"]).stdout;
  assert.match(installed, /agy: hooks in .*hooks\.json, version \d+\.\d+\.\d+\n/);
  // The stub CLIs install version 0.0.1 of the Claude Code plugin and the Pi package.
  assert.match(installed, /claude: plugin installed, version 0\.0\.1/);
  assert.match(installed, /pi: package installed, version 0\.0\.1/);
  assert.match(installed, /The Claude Code plugin is 0\.0\.1, older than agent-guards .*Run "agent-guards update claude"/);
  assert.match(installed, /The Pi package is 0\.0\.1, older than .*Run "agent-guards update pi"/);
  // A launcher and agy hooks that point to a removed package.
  fs.writeFileSync(path.join(box.home, ".copilot/hooks/agent-guards/package-root"), "/no/such/dir\n");
  const agyFile = path.join(box.home, ".gemini/config/hooks.json");
  fs.writeFileSync(agyFile, fs.readFileSync(agyFile, "utf8").replaceAll(ROOT, "/no/such/dir"));

  const r = box.run(["doctor"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^agent-guards \d+\.\d+\.\d+/);
  assert.match(r.stdout, /claude: plugin installed/);
  assert.match(r.stdout, /copilot: user hooks: .*broken/);
  assert.match(r.stdout, /agy: hooks in .*broken: package not found at "\/no\/such\/dir"/);
  assert.match(r.stdout, /Run "agent-guards install agy" again/);
  assert.match(r.stdout, /opencode: plugin in /);
  assert.match(r.stdout, /pi: package installed/);
  assert.match(r.stdout, /Run "agent-guards install copilot" again/);
  assert.match(r.stdout, /Run "agent-guards init"/);

  // A disabled plugin is reported, and install enables it again.
  const plugins = path.join(box.base, "state", "plugins.json");
  const list = JSON.parse(fs.readFileSync(plugins, "utf8"));
  fs.writeFileSync(plugins, JSON.stringify(list.map((p) => ({ ...p, enabled: false }))));
  const disabled = box.run(["doctor"]);
  assert.match(disabled.stdout, /claude: plugin installed \(disabled\)/);
  assert.match(disabled.stdout, /plugin is disabled, so no guard runs/);
  const enable = box.run(["install", "claude"]);
  assert.equal(enable.status, 0, enable.stdout);
  assert.match(enable.stdout, /enabled agent-guards@agent-plugins/);
  assert.ok(box.calls().includes("claude plugin enable agent-guards@agent-plugins --scope user"));
  assert.match(box.run(["doctor"]).stdout, /claude: plugin installed(?! \()/);
});
