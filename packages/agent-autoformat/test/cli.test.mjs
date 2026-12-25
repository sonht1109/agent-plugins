// Run: node --test test/cli.test.mjs
// Runs the CLI with a temp HOME and stub tool CLIs on PATH.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { afterEach, describe, test } from "node:test";
import { makeRepo, PKG, readJson, ROOT, sandbox, tempDir } from "./helpers.mjs";

let box;
afterEach(() => box?.cleanup());

function fullSandbox() {
  box = sandbox(["claude", "codex", "pi", "opencode", "npm"]);
  fs.mkdirSync(path.join(box.home, ".copilot"));
  fs.mkdirSync(path.join(box.home, ".config/opencode"), { recursive: true });
  fs.mkdirSync(path.join(box.home, ".gemini/config"), { recursive: true });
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

describe("install, doctor, uninstall", () => {
  test("a tool that is not installed is skipped", () => {
    box = sandbox();
    const r = box.run(["install", "all"]);
    assert.equal(r.status, 0, r.stderr);
    for (const tool of [
      "claude",
      "codex",
      "copilot",
      "agy",
      "opencode",
      "pi",
    ]) {
      assert.equal(r.results[tool]?.status, "skipped", `${tool}: ${r.stdout}`);
    }
  });

  test("all tools install, a second run gives the same files, and uninstall removes only ours", () => {
    fullSandbox();
    const first = box.run(["install", "all"]);
    assert.equal(first.status, 0, first.stdout + first.stderr);
    for (const tool of [
      "claude",
      "codex",
      "copilot",
      "agy",
      "opencode",
      "pi",
    ]) {
      assert.equal(
        first.results[tool]?.status,
        "ok",
        `${tool}: ${first.stdout}`,
      );
    }
    const files = snapshot(box.home);

    const second = box.run(["install", "all"]);
    assert.equal(second.status, 0, second.stdout);
    assert.deepEqual(
      snapshot(box.home),
      files,
      "a second install changes nothing",
    );
    assert.deepEqual(
      readJson(path.join(box.home, ".config/opencode/opencode.json")).plugins,
      [PKG],
    );

    const hooks = readJson(
      path.join(box.home, ".copilot/hooks/agent-autoformat.json"),
    );
    assert.equal(hooks.version, 1);
    assert.deepEqual(Object.keys(hooks.hooks), [
      "preToolUse",
      "postToolUse",
      "agentStop",
      "sessionEnd",
    ]);
    const launcher = path.join(box.home, ".copilot/hooks/agent-autoformat");
    assert.equal(
      fs.readFileSync(path.join(launcher, "package-root"), "utf8"),
      `${ROOT}\n`,
    );

    const agy = readJson(path.join(box.home, ".gemini/config/hooks.json"))[
      "agent-autoformat"
    ];
    assert.deepEqual(Object.keys(agy), ["PreToolUse", "PostToolUse", "Stop"]);

    const codex = readJson(path.join(box.home, ".codex/hooks.json")).hooks;
    assert.deepEqual(Object.keys(codex), [
      "PreToolUse",
      "PostToolUse",
      "Stop",
      "SubagentStop",
    ]);
    assert.match(
      codex.PostToolUse[0].hooks[0].command,
      /adapters\/codex\/format-edits\.mjs"? record$/,
    );

    const doctor = box.run(["doctor"]);
    assert.equal(doctor.status, 0, doctor.stderr);
    assert.match(doctor.stdout, /agent-autoformat \d+\.\d+\.\d+/);
    for (const tool of [
      "claude",
      "copilot",
      "codex",
      "agy",
      "opencode",
      "pi",
    ]) {
      assert.match(doctor.stdout, new RegExp(`  ${tool}: `), doctor.stdout);
    }

    const removed = box.run(["uninstall", "all"]);
    assert.equal(removed.status, 0, removed.stdout + removed.stderr);
    for (const tool of [
      "claude",
      "codex",
      "copilot",
      "agy",
      "opencode",
      "pi",
    ]) {
      assert.equal(
        removed.results[tool]?.status,
        "ok",
        `${tool}: ${removed.stdout}`,
      );
    }
    assert.equal(
      fs.existsSync(
        path.join(box.home, ".copilot/hooks/agent-autoformat.json"),
      ),
      false,
    );
    assert.equal(
      fs.existsSync(path.join(box.home, ".gemini/config/hooks.json")),
      false,
    );
    assert.equal(
      fs.existsSync(path.join(box.home, ".codex/hooks.json")),
      false,
    );
    assert.deepEqual(
      readJson(path.join(box.home, ".config/opencode/opencode.json")).plugins,
      [],
    );
    assert.deepEqual(
      readJson(path.join(box.home, ".pi/agent/settings.json")).packages,
      [],
    );
  });

  test("copilot --project writes the project hooks file and removes it", () => {
    fullSandbox();
    const r = box.run(["install", "copilot", "--project"]);
    assert.equal(r.results.copilot?.status, "ok", r.stdout);
    const file = path.join(box.cwd, ".github/hooks/agent-autoformat.json");
    const hooks = readJson(file);
    assert.match(hooks.hooks.postToolUse[0].command, /launch\.sh"? record$/);
    assert.equal(box.run(["uninstall", "copilot", "--project"]).status, 0);
    assert.equal(fs.existsSync(file), false);
  });

  test("the installed Copilot hook formats through the launcher", () => {
    fullSandbox();
    assert.equal(box.run(["install", "copilot"]).status, 0);
    const hooks = readJson(
      path.join(box.home, ".copilot/hooks/agent-autoformat.json"),
    );
    const tmp = tempDir();
    try {
      const repo = makeRepo(tmp);
      const config = path.join(repo, ".prettierrc");
      fs.writeFileSync(config, "{}\n");
      const file = path.join(repo, "src/a.js");
      fs.writeFileSync(file, 'a = "1"\n');
      const env = {
        ...process.env,
        ...box.env,
        PATH: `${path.dirname(process.execPath)}:${box.env.PATH}`,
        AGENT_AUTOFORMAT_CACHE_DIR: path.join(tmp, "cache"),
        PRETTIER_LOG: path.join(tmp, "prettier.log"),
      };
      const command = (entry) => hooks.hooks[entry][0].command;
      const payload = {
        sessionId: "cp1",
        cwd: repo,
        toolName: "edit",
        toolArgs: JSON.stringify({ path: file }),
      };
      let r = spawnSync("sh", ["-c", command("postToolUse")], {
        input: JSON.stringify(payload),
        env,
        encoding: "utf8",
      });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(
        fs.readFileSync(file, "utf8"),
        'a = "1"\n',
        "an edit must not format",
      );
      r = spawnSync("sh", ["-c", command("agentStop")], {
        input: JSON.stringify({ sessionId: "cp1", cwd: repo }),
        env,
        encoding: "utf8",
      });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(
        fs.readFileSync(file, "utf8"),
        "a = '1'\n",
        "the stop hook must format",
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
