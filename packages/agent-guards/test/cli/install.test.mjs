// Run: node --test test/cli/install.test.mjs
// Runs the CLI with a temp HOME and stub claude and pi CLIs on PATH.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { afterEach, describe, test } from "node:test";
import { MASKED_SECRETS_RULE } from "../../core/rule.mjs";
import { readJson, ROOT, sandbox } from "./helpers.mjs";

const PKG = "@sonht1109/agent-guards";
let box;
afterEach(() => box?.cleanup());

/** A sandbox where every tool is installed. */
function fullSandbox() {
  box = sandbox(["claude", "pi"]);
  fs.mkdirSync(path.join(box.home, ".copilot"));
  fs.mkdirSync(path.join(box.home, ".config", "opencode"), { recursive: true });
  fs.mkdirSync(path.join(box.home, ".gemini", "config"), { recursive: true });
  return box;
}

const snapshot = (dir) => {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = fs.readFileSync(p, "utf8");
    }
  };
  walk(dir);
  return out;
};

describe("init", () => {
  test("creates the missing files and keeps the existing ones", () => {
    box = sandbox();
    const dir = path.join(box.home, ".config", "agent-guards");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, ".agentignore"), "my-rules\n");

    for (let i = 0; i < 2; i++) {
      const r = box.run(["init"]);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, /kept\s+.*\.agentignore/);
      assert.match(r.stdout, i === 0 ? /created .*secretmask\.config\.json/ : /kept\s+.*secretmask/);
    }
    assert.equal(fs.readFileSync(path.join(dir, ".agentignore"), "utf8"), "my-rules\n");
    const config = path.join(dir, "secretmask.config.json");
    assert.deepEqual(readJson(config), readJson(path.join(ROOT, "examples/secretmask.config.json.example")));
    assert.equal(fs.statSync(config).mode & 0o077, 0);
  });

  test("reports a file it cannot create and exits 1", () => {
    box = sandbox();
    const blocker = path.join(box.base, "not-a-dir");
    fs.writeFileSync(blocker, "x");
    const r = box.run(["init"], { env: { AGENT_GUARDS_CONFIG_DIR: blocker } });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /failed/);
  });
});

describe("install", () => {
  test("a tool that is not installed is skipped", () => {
    box = sandbox();
    const r = box.run(["install", "all"]);
    assert.equal(r.status, 0, r.stderr);
    for (const tool of ["claude", "copilot", "agy", "opencode", "pi"]) {
      assert.equal(r.results[tool]?.status, "skipped", `${tool}: ${r.stdout}`);
    }
    assert.deepEqual(fs.readdirSync(box.home), []);
  });

  test("all tools: ok, and a second run gives the same files", () => {
    fullSandbox();
    const first = box.run(["install", "all"]);
    assert.equal(first.status, 0, first.stdout + first.stderr);
    for (const tool of ["claude", "copilot", "agy", "opencode", "pi"]) {
      assert.equal(first.results[tool]?.status, "ok", `${tool}: ${first.stdout}`);
    }
    const files = snapshot(box.home);
    const callCount = box.calls().length;

    const second = box.run(["install", "all"]);
    assert.equal(second.status, 0);
    assert.deepEqual(snapshot(box.home), files);
    // The second run only lists. It does not add or install again.
    const again = box.calls().slice(callCount);
    assert.ok(again.every((c) => / list /.test(` ${c} `)), again.join("\n"));

    assert.deepEqual(box.calls().filter((c) => !/ list/.test(c)), [
      "claude plugin marketplace add sonht1109/agent-plugins",
      "claude plugin install agent-guards@agent-plugins",
      `pi install npm:${PKG}`,
    ]);
    assert.deepEqual(readJson(path.join(box.home, ".config/opencode/opencode.json")).plugins, [PKG]);

    const hooks = readJson(path.join(box.home, ".copilot/hooks/agent-guards.json"));
    assert.equal(hooks.version, 1);
    assert.deepEqual(Object.keys(hooks.hooks), ["sessionStart", "preToolUse", "postToolUse"]);
    const launcherDir = path.join(box.home, ".copilot/hooks/agent-guards");
    assert.equal(fs.readFileSync(path.join(launcherDir, "package-root"), "utf8"), `${ROOT}\n`);

    // The hook command runs the adapter through the launcher.
    const command = hooks.hooks.sessionStart[0].command;
    assert.match(command, / sh "\$HOME\/\.copilot\/hooks\/agent-guards\/launch\.sh" session-start$/);
    const r = spawnSync("sh", ["-c", command], {
      input: "{}",
      env: { ...box.env, PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin` },
      encoding: "utf8",
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).additionalContext, MASKED_SECRETS_RULE);

    // agy: one named hook that runs the agy adapters from the package.
    const agy = readJson(path.join(box.home, ".gemini/config/hooks.json"))["agent-guards"];
    assert.deepEqual(Object.keys(agy), ["SessionStart", "PreToolUse", "PostToolUse"]);
    assert.equal(agy.PreToolUse[0].matcher, "*");
    assert.equal(agy.PreToolUse[0].hooks.length, 2);
    const agyRun = spawnSync("sh", ["-c", agy.SessionStart[0].command], {
      input: "{}",
      env: { ...box.env, PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin` },
      encoding: "utf8",
    });
    assert.equal(agyRun.status, 0, agyRun.stderr);
    assert.equal(JSON.parse(agyRun.stdout).injectSteps[0].systemMessage.systemMessage, MASKED_SECRETS_RULE);
  });

  test("a failed tool does not stop the others, and the exit code is 1", () => {
    fullSandbox();
    const r = box.run(["install", "all"], { env: { STUB_FAIL: "claude plugin install" } });
    assert.equal(r.status, 1);
    assert.equal(r.results.claude.status, "failed");
    assert.match(r.results.claude.message, /stub failure/);
    for (const tool of ["copilot", "agy", "opencode", "pi"]) assert.equal(r.results[tool].status, "ok");

    // The marketplace was added. A second run adds only the plugin.
    const retry = box.run(["install", "claude"]);
    assert.equal(retry.status, 0);
    assert.equal(box.calls().filter((c) => c.includes("marketplace add")).length, 1);
  });

  test("a write error fails only that tool", () => {
    fullSandbox();
    fs.writeFileSync(path.join(box.home, ".copilot", "hooks"), "not a dir");
    const r = box.run(["install", "all"]);
    assert.equal(r.status, 1);
    assert.equal(r.results.copilot.status, "failed");
    assert.match(r.results.copilot.message, /^E[A-Z]+: cannot write/);
    assert.equal(r.results.opencode.status, "ok");
  });

  test("OpenCode: a JSONC or bad config is not edited; an existing config keeps its keys", () => {
    fullSandbox();
    const file = path.join(box.home, ".config/opencode/opencode.json");
    const jsonc = '{\n  // my comment\n  "plugin": ["other"]\n}\n';
    fs.writeFileSync(file, jsonc);
    const r = box.run(["install", "opencode"]);
    assert.equal(r.results.opencode.status, "skipped");
    assert.ok(r.results.opencode.message.includes(`"plugins": ["${PKG}"]`), r.stdout);
    assert.equal(fs.readFileSync(file, "utf8"), jsonc);

    fs.writeFileSync(file, JSON.stringify({ model: "m", plugin: ["other"] }));
    assert.equal(box.run(["install", "opencode"]).results.opencode.status, "ok");
    assert.deepEqual(readJson(file), { model: "m", plugin: ["other", PKG] });
  });

  test("agy: a hooks.json that does not parse is not edited", () => {
    fullSandbox();
    const file = path.join(box.home, ".gemini/config/hooks.json");
    const text = '{\n  // my hook\n  "mine": {}\n}\n';
    fs.writeFileSync(file, text);
    for (const action of ["install", "uninstall"]) {
      const r = box.run([action, "agy"]);
      assert.equal(r.status, 0, r.stdout);
      assert.equal(r.results.agy.status, "skipped");
      assert.match(r.results.agy.message, /has comments or is not valid JSON/);
    }
    assert.equal(fs.readFileSync(file, "utf8"), text);
  });

  test("Copilot: an install from an npx cache is refused", () => {
    box = sandbox();
    const copy = path.join(box.base, "_npx", "abc", "node_modules", "@sonht1109", "agent-guards");
    fs.mkdirSync(copy, { recursive: true });
    for (const name of ["package.json", "bin", "cli", "core", "adapters", "examples"]) {
      fs.cpSync(path.join(ROOT, name), path.join(copy, name), { recursive: true });
    }
    fs.mkdirSync(path.join(box.home, ".copilot"));
    const r = spawnSync(process.execPath, [path.join(copy, "bin/agent-guards.mjs"), "install", "copilot"], {
      cwd: box.cwd,
      env: box.env,
      encoding: "utf8",
    });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /copilot\s+failed .*npm i -g @sonht1109\/agent-guards/);
    assert.equal(fs.existsSync(path.join(box.home, ".copilot/hooks")), false);
  });

  test("--project writes the Copilot project hooks file; other tools skip it", () => {
    box = sandbox(["claude"]);
    const r = box.run(["install", "all", "--project"]);
    assert.equal(r.results.copilot.status, "ok", r.stdout);
    assert.equal(r.results.claude.status, "skipped");
    const file = path.join(box.cwd, ".github/hooks/agent-guards.json");
    assert.equal(readJson(file).hooks.preToolUse.length, 2);
    assert.ok(fs.existsSync(path.join(box.home, ".copilot/hooks/agent-guards/launch.sh")));
    assert.equal(fs.existsSync(path.join(box.home, ".copilot/hooks/agent-guards.json")), false);

    // A teammate without the launcher: each hook warns and exits 0.
    fs.rmSync(path.join(box.home, ".copilot/hooks/agent-guards"), { recursive: true });
    for (const [name, [hook]] of Object.entries(readJson(file).hooks)) {
      const h = spawnSync("sh", ["-c", hook.command], { input: "{}", env: box.env, encoding: "utf8" });
      assert.equal(h.status, 0, `${name}: ${h.stderr}`);
      assert.equal(h.stdout, "");
      assert.match(h.stderr, /launcher not found/);
    }
  });
});

describe("uninstall", () => {
  test("removes only our entries, and a second run is ok", () => {
    fullSandbox();
    assert.equal(box.run(["install", "all"]).status, 0);
    assert.equal(box.run(["install", "copilot", "--project"]).status, 0);
    const other = path.join(box.home, ".copilot/hooks/other.json");
    fs.writeFileSync(other, "{}");
    const opencode = path.join(box.home, ".config/opencode/opencode.json");
    const config = readJson(opencode);
    config.plugins.unshift("other-plugin");
    fs.writeFileSync(opencode, JSON.stringify(config));
    const piSettings = path.join(box.home, ".pi/agent/settings.json");
    const settings = readJson(piSettings);
    settings.packages.unshift("npm:other");
    fs.writeFileSync(piSettings, JSON.stringify(settings));
    const agyHooks = path.join(box.home, ".gemini/config/hooks.json");
    fs.writeFileSync(agyHooks, JSON.stringify({ mine: { Stop: [] }, ...readJson(agyHooks) }));

    for (let i = 0; i < 2; i++) {
      const r = box.run(["uninstall", "all"]);
      assert.equal(r.status, 0, r.stdout);
      for (const tool of ["claude", "copilot", "agy", "opencode", "pi"]) {
        assert.equal(r.results[tool].status, "ok", `${tool}: ${r.stdout}`);
        if (i === 1) assert.match(r.results[tool].message, /not installed/);
      }
    }
    assert.deepEqual(readJson(opencode).plugins, ["other-plugin"]);
    assert.deepEqual(readJson(piSettings).packages, ["npm:other"]);
    assert.deepEqual(readJson(agyHooks), { mine: { Stop: [] } });
    assert.deepEqual(fs.readdirSync(path.join(box.home, ".copilot/hooks")), ["other.json"]);
    assert.ok(box.calls().includes("claude plugin uninstall agent-guards@agent-plugins"));
    assert.ok(!box.calls().some((c) => c.includes("marketplace remove")));
    // The project file stays until "uninstall copilot --project".
    const project = path.join(box.cwd, ".github/hooks/agent-guards.json");
    assert.ok(fs.existsSync(project));
    assert.equal(box.run(["uninstall", "copilot", "--project"]).status, 0);
    assert.equal(fs.existsSync(project), false);
  });
});
