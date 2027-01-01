// Run: node --test test/cli/install.test.mjs
// Runs the CLI with a temp HOME and stub claude and pi CLIs on PATH.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { afterEach, describe, test } from "node:test";
import { MASKED_SECRETS_RULE } from "../../core/rule.mjs";
import { readJson, ROOT, sandbox, VERSION } from "./helpers.mjs";

const PKG = "@sonht1109/agent-guards";
let box;
afterEach(() => box?.cleanup());

/** A sandbox where every tool is installed. */
function fullSandbox() {
  box = sandbox(["codex", "claude", "pi", "opencode", "npm"]);
  fs.mkdirSync(path.join(box.home, ".copilot"));
  fs.mkdirSync(path.join(box.home, ".config", "opencode"), { recursive: true });
  fs.mkdirSync(path.join(box.home, ".gemini", "config"), { recursive: true });
  return box;
}

/** Copies the package files into <dir>/@sonht1109/agent-guards. */
function copyPackage(dir) {
  const copy = path.join(dir, PKG);
  fs.mkdirSync(copy, { recursive: true });
  for (const name of ["package.json", "bin", "cli", "core", "adapters", "examples"]) {
    fs.cpSync(path.join(ROOT, name), path.join(copy, name), { recursive: true });
  }
  return copy;
}

function writeVersion(dir, version) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: PKG, version }));
}

const opencodeCache = () => path.join(box.home, ".cache/opencode/npm", `${PKG}@latest`);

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
  test("creates a private key once and never replaces an invalid one", () => {
    box = sandbox();
    const key = path.join(box.home, ".local/share/agent-guards/master.key");
    assert.equal(box.run(["init"]).status, 0);
    const first = fs.readFileSync(key, "utf8");
    assert.equal(fs.statSync(key).mode & 0o777, 0o600);
    const rerun = box.run(["init"]);
    assert.match(rerun.stdout, /kept\s+.*master\.key/);
    assert.ok(!rerun.stdout.includes(first.trim()));
    assert.equal(fs.readFileSync(key, "utf8"), first);
    fs.writeFileSync(key, "broken-fixture");
    assert.equal(box.run(["init"]).status, 1);
    assert.equal(fs.readFileSync(key, "utf8"), "broken-fixture");
  });

  test("creates the missing files and keeps the existing ones", () => {
    box = sandbox();
    const dir = path.join(box.home, ".config", "agent-guards");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, ".agentignore"), "my-rules\n");

    for (let i = 0; i < 2; i++) {
      const r = box.run(["init"]);
      assert.equal(r.status, 0, r.stderr);
      assert.doesNotMatch(r.stdout, /\.agentignore/);
      assert.match(r.stdout, i === 0 ? /created .*secretmask\.config\.json/ : /kept\s+.*secretmask/);
    }
    assert.equal(fs.readFileSync(path.join(dir, ".agentignore"), "utf8"), "my-rules\n");
    const config = path.join(dir, "secretmask.config.json");
    assert.deepEqual(readJson(config), readJson(path.join(ROOT, "examples/secretmask.config.json.example")));
    assert.equal(fs.statSync(config).mode & 0o077, 0);
  });

  test("only initializes SecretMask and reports inactive rules without printing them", () => {
    box = sandbox();
    const dir = path.join(box.home, ".config", "agent-guards");
    assert.equal(box.run(["init"]).status, 0);
    assert.deepEqual(fs.readdirSync(dir), ["secretmask.config.json"]);
    for (const parent of [dir, box.cwd])
      fs.writeFileSync(path.join(parent, ".agentignore"), "private-pattern\n");
    const result = box.run(["doctor"]);
    assert.match(result.stdout, /no longer enforced/);
    assert.equal(result.stdout.match(/Inactive rule file:/g).length, 2);
    assert.doesNotMatch(result.stdout, /private-pattern|Run "agent-guards init"/);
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
    for (const tool of ["claude", "codex", "copilot", "agy", "opencode", "pi"]) {
      assert.equal(r.results[tool]?.status, "skipped", `${tool}: ${r.stdout}`);
    }
    // Without npm, update fails the global step and still checks each tool.
    const update = box.run(["update"]);
    assert.equal(update.status, 1, update.stdout);
    assert.match(update.results.npm.message, /npm not found/);
    for (const tool of ["claude", "codex", "copilot", "agy", "opencode", "pi"]) {
      assert.equal(update.results[tool]?.status, "skipped", `${tool}: ${update.stdout}`);
    }
    assert.deepEqual(fs.readdirSync(box.home), []);
  });

  test("all tools: ok, and a second run gives the same files", () => {
    fullSandbox();
    const first = box.run(["install", "all"]);
    assert.equal(first.status, 0, first.stdout + first.stderr);
    for (const tool of ["claude", "codex", "copilot", "agy", "opencode", "pi"]) {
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
    assert.equal(hooks.hooks.preToolUse.length, 1);
    assert.match(hooks.hooks.preToolUse[0].command, /secretmask pre$/);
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
    assert.equal(agy.PreToolUse[0].hooks.length, 1);
    assert.match(agy.PreToolUse[0].hooks[0].command, /secretmask\.mjs" pre$/);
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
    for (const tool of ["codex", "copilot", "agy", "opencode", "pi"]) assert.equal(r.results[tool].status, "ok");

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

  test("Copilot: an install from an npx cache is refused, and so is an update", () => {
    box = sandbox(["npm"]);
    const copy = copyPackage(path.join(box.base, "_npx", "abc", "node_modules"));
    fs.mkdirSync(path.join(box.home, ".copilot"));
    const cli = (...args) =>
      spawnSync(process.execPath, [path.join(copy, "bin/agent-guards.mjs"), ...args], {
        cwd: box.cwd,
        env: box.env,
        encoding: "utf8",
      });
    const r = cli("install", "copilot");
    assert.equal(r.status, 1);
    assert.match(r.stdout, /copilot\s+failed .*npm i -g @sonht1109\/agent-guards/);
    assert.equal(fs.existsSync(path.join(box.home, ".copilot/hooks")), false);

    const update = cli("update");
    assert.equal(update.status, 1);
    assert.match(update.stdout, /npm\s+failed .*npx cache/);
    assert.deepEqual(box.calls(), []);
  });

  test("--project writes the Copilot project hooks file; other tools skip it", () => {
    box = sandbox(["claude"]);
    const r = box.run(["install", "all", "--project"]);
    assert.equal(r.results.copilot.status, "ok", r.stdout);
    assert.equal(r.results.claude.status, "skipped");
    const file = path.join(box.cwd, ".github/hooks/agent-guards.json");
    assert.equal(readJson(file).hooks.preToolUse.length, 1);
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
      for (const tool of ["claude", "codex", "copilot", "agy", "opencode", "pi"]) {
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

describe("update", () => {
  /** All tools installed, and an old copy in the OpenCode cache. */
  function installedSandbox() {
    fullSandbox();
    assert.equal(box.run(["install", "all"]).status, 0);
    writeVersion(path.join(opencodeCache(), "1", "node_modules", PKG), "0.0.1");
    return box;
  }

  test("refresh removes obsolete registrations and keeps other agy hooks", () => {
    installedSandbox();
    const copilot = path.join(box.home, ".copilot/hooks/agent-guards.json");
    const agy = path.join(box.home, ".gemini/config/hooks.json");
    const old = readJson(copilot);
    old.hooks.preToolUse.unshift({ command: "launch.sh agentignore" });
    fs.writeFileSync(copilot, JSON.stringify(old));
    const entries = readJson(agy);
    entries.other = { enabled: true };
    entries["agent-guards"].PreToolUse[0].hooks.unshift({ command: "node agentignore.mjs" });
    fs.writeFileSync(agy, JSON.stringify(entries));
    assert.match(box.run(["doctor"]).stdout, /Retired hook/);
    const r = box.run(["update", "all", "--skip-global"]);
    assert.equal(r.status, 0, r.stdout);
    assert.match(r.stderr, /no longer enforced/);
    assert.deepEqual(readJson(agy).other, entries.other);
    for (const file of [copilot, agy]) assert.doesNotMatch(fs.readFileSync(file, "utf8"), /agentignore/);
    assert.doesNotMatch(box.run(["doctor"]).stdout, /Retired hook/);
  });

  test("updates the global package and the copy of each tool; a second run changes nothing", () => {
    installedSandbox();
    const r = box.run(["update", "all"]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.results.npm.message, new RegExp(`^installed ${VERSION}\\. This CLI runs from `));
    assert.equal(r.results.claude.message, `updated 0.0.1 -> ${VERSION}. Restart Claude Code`);
    for (const tool of ["codex", "copilot", "agy"]) assert.equal(r.results[tool].message, `the hooks use ${ROOT} (${VERSION})`);
    assert.equal(r.results.opencode.message, `updated 0.0.1 -> ${VERSION}. Restart OpenCode`);
    assert.equal(r.results.pi.message, `updated 0.0.1 -> ${VERSION}. Restart pi`);
    const calls = box.calls().filter((c) => !/ list|^npm root/.test(c));
    assert.deepEqual(calls.slice(-5), [
      `npm i -g ${PKG}@latest`,
      "claude plugin marketplace update agent-plugins",
      "claude plugin update agent-guards@agent-plugins --scope user",
      `opencode plugin update ${PKG}`,
      `pi update --extension npm:${PKG}`,
    ]);
    assert.doesNotMatch(box.run(["doctor"]).stdout, /older than/);

    const again = box.run(["update", "all"]);
    assert.equal(again.status, 0, again.stdout);
    assert.ok(again.results.npm.message.startsWith(`already ${VERSION}. This CLI runs from `), again.stdout);
    for (const tool of ["claude", "opencode", "pi"]) assert.equal(again.results[tool].message, `already ${VERSION}`);
    assert.equal(box.calls().filter((c) => c.startsWith("opencode plugin update")).length, 1);
  });

  test("a failed step does not stop the others, and the exit code is 1", () => {
    for (const [fail, tool, status, message] of [
      ["npm i -g", "npm", "failed", /^npm i -g @sonht1109\/agent-guards@latest failed: stub failure/],
      ["claude plugin marketplace update", "claude", "failed", /^marketplace update failed: stub failure/],
      ["claude plugin update", "claude", "failed", /^plugin update failed: stub failure/],
      ["pi update", "pi", "failed", /^pi update failed: stub failure/],
      // OpenCode: when its update fails, only the cache of this package is removed.
      ["opencode plugin update", "opencode", "ok", /^removed the cached 0\.0\.1 in .*Restart OpenCode$/],
    ]) {
      installedSandbox();
      const r = box.run(["update"], { env: { STUB_FAIL: fail } });
      assert.equal(r.status, status === "failed" ? 1 : 0, `${fail}: ${r.stdout}`);
      assert.equal(r.results[tool].status, status, `${fail}: ${r.stdout}`);
      assert.match(r.results[tool].message, message);
      for (const other of ["npm", "claude", "codex", "copilot", "agy", "opencode", "pi"].filter((t) => t !== tool))
        assert.equal(r.results[other].status, "ok", `${fail}, ${other}: ${r.stdout}`);
      if (tool === "opencode") assert.equal(fs.existsSync(opencodeCache()), false);
      box.cleanup();
    }

    // A pinned OpenCode version is not changed.
    installedSandbox();
    const file = path.join(box.home, ".config/opencode/opencode.json");
    fs.writeFileSync(file, JSON.stringify({ plugins: [`${PKG}@0.0.1`] }));
    const pinned = box.run(["update", "opencode", "--skip-global"]);
    assert.equal(pinned.results.opencode.status, "skipped");
    assert.match(pinned.results.opencode.message, /pins version 0\.0\.1/);
    assert.ok(!box.calls().some((c) => c.startsWith("npm")));
  });

  test("when npm updates the global copy that runs, the new copy updates the tools", () => {
    box = sandbox(["npm", "claude"]);
    assert.equal(box.run(["install", "claude"]).status, 0);
    const copy = copyPackage(box.npmRoot);
    const r = spawnSync(process.execPath, [path.join(copy, "bin/agent-guards.mjs"), "update", "claude"], {
      cwd: box.cwd,
      env: { ...box.env, STUB_NPM_VERSION: "9.9.9" },
      encoding: "utf8",
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const lines = r.stdout.trim().split("\n");
    assert.equal(lines.length, 2, r.stdout);
    assert.match(lines[0], new RegExp(`^npm +ok +updated ${VERSION} -> 9\\.9\\.9$`));
    // The new copy (9.9.9) compares the plugin with its own version.
    assert.match(lines[1], /^claude +ok +updated 0\.0\.1 -> .*older than agent-guards 9\.9\.9/);
    assert.equal(box.calls().filter((c) => c.startsWith("claude plugin update")).length, 1);
  });
});

test("Codex preserves unrelated hooks and settings, handles CODEX_HOME and repairs a partial install", () => {
  box = sandbox(["codex"]);
  const dir = path.join(box.home, "custom codex");
  fs.mkdirSync(dir);
  const file = path.join(dir, "hooks.json");
  const run = (...args) => box.run(args, { env: { CODEX_HOME: dir } });
  const other = { type: "command", command: "my-hook" };
  const original = { description: "user hooks", hooks: { PreToolUse: [{ matcher: "Bash", hooks: [other] }] } };
  fs.writeFileSync(file, JSON.stringify(original));
  assert.match(run("install", "codex").stdout, /\/hooks/);
  const { hooks } = readJson(file);
  assert.equal(hooks.PreToolUse.length, 2);
  const command = hooks.SessionStart[0].hooks[0].command;
  const result = spawnSync("sh", ["-c", command], {
    input: JSON.stringify({ hook_event_name: "SessionStart" }),
    env: { ...box.env, PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin` },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).hookSpecificOutput.additionalContext, MASKED_SECRETS_RULE);
  assert.match(run("doctor").stdout, /codex: hooks in .*custom codex.*Verify trust/);
  delete hooks.SessionStart;
  fs.writeFileSync(file, JSON.stringify({ ...original, hooks }));
  assert.match(run("doctor").stdout, /Codex hooks are incomplete/);
  assert.equal(run("update", "codex", "--skip-global").status, 0);
  assert.ok(readJson(file).hooks.SessionStart);
  assert.equal(run("uninstall", "codex").status, 0);
  assert.deepEqual(readJson(file), original);
});

test("Codex leaves malformed shared hooks files untouched", () => {
  box = sandbox(["codex"]);
  const dir = path.join(box.home, ".codex");
  fs.mkdirSync(dir);
  const file = path.join(dir, "hooks.json");
  for (const text of ["bad json", "[]", '{"hooks":null}', '{"hooks":{"PreToolUse":[{}]}}']) {
    fs.writeFileSync(file, text);
    for (const cmd of ["install", "uninstall"]) {
      assert.equal(box.run([cmd, "codex"]).status, 1);
      assert.equal(fs.readFileSync(file, "utf8"), text);
    }
  }
});
