// Run: node --test test/secretmask/hook.test.mjs
// Tests the hook runtime. test/adapters/hooks.test.mjs tests the adapters.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CLAUDE = path.join(ROOT, "adapters/claude/secretmask.mjs");
const HOOK = "../../core/secretmask/hook.mjs";
const SECRET = "S3cr3tP4ssw0rd123";

let tmp;
let env;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "secretmask-"));
  fs.writeFileSync(path.join(tmp, "config.json"), "{}");
  env = {
    ...process.env,
    XDG_DATA_HOME: path.join(tmp, "data"),
    SECRETMASK_STATE_DIR: path.join(tmp, "state"),
    SECRETMASK_CONFIG: path.join(tmp, "config.json"),
  };
  process.env.XDG_DATA_HOME = env.XDG_DATA_HOME;
  process.env.SECRETMASK_STATE_DIR = env.SECRETMASK_STATE_DIR;
  process.env.SECRETMASK_CONFIG = env.SECRETMASK_CONFIG;
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("hook runtime", () => {
  test("post saves a private session file; pre restores from it", async () => {
    const { handlePostToolUse, handlePreToolUse } = await import(HOOK);
    const raw = { session_id: "rt-1", cwd: tmp };
    const post = handlePostToolUse(raw, {
      stdout: `DB_PASSWORD=${SECRET}`,
      n: 1,
    });
    assert.doesNotMatch(JSON.stringify(post.output), new RegExp(SECRET));
    assert.equal(post.output.n, 1);

    const files = fs.readdirSync(env.SECRETMASK_STATE_DIR);
    assert.equal(files.length, 1);
    const mode = fs.statSync(path.join(env.SECRETMASK_STATE_DIR, files[0])).mode;
    assert.equal(mode & 0o077, 0);

    const ph = post.output.stdout.split("=")[1];
    const pre = handlePreToolUse(raw, { command: `psql -p '${ph}'` });
    assert.equal(pre.input.command, `psql -p '${SECRET}'`);
    assert.equal(handlePreToolUse(raw, { command: "ls" }), null);
    assert.equal(handlePostToolUse(raw, { stdout: "nothing here" }), null);
  });

  test("a session dump is omitted even in another session, without copying its mappings", async () => {
    const { handlePostToolUse } = await import(HOOK);
    const dir = env.SECRETMASK_STATE_DIR;
    const prior = fs.readdirSync(dir);
    handlePostToolUse({ session_id: "dump-source", cwd: tmp }, `DB_PASSWORD=${SECRET}`);
    const files = fs.readdirSync(dir);
    const file = files.find((name) => !prior.includes(name));
    const dump = fs.readFileSync(path.join(dir, file), "utf8");
    const parsed = JSON.parse(dump);
    const raw = { session_id: "dump-reader", cwd: tmp };
    for (const stdout of [dump, JSON.stringify(parsed, null, 2), parsed]) {
      const result = handlePostToolUse(raw, { stdout, code: 0 });
      assert.deepEqual(result.output, { stdout: "[SecretMask session data omitted]", code: 0 });
    }
    assert.deepEqual(fs.readdirSync(dir), files);
  });

  test("an expired mapping is removed from disk on restoration", async (t) => {
    const { handlePostToolUse, handlePreToolUse } = await import(HOOK);
    const raw = { session_id: "expired", cwd: tmp };
    const dir = env.SECRETMASK_STATE_DIR;
    const prior = fs.readdirSync(dir);
    const post = handlePostToolUse(raw, `DB_PASSWORD=${SECRET}`);
    const file = fs.readdirSync(dir).find((name) => !prior.includes(name));
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 2 * 60 * 60 * 1000 });
    assert.match(handlePreToolUse(raw, { command: post.output }).deny, /unknown placeholder/);
    const { loadSession, loadContext } = await import(HOOK);
    const { key, config } = loadContext(raw);
    assert.equal(loadSession(key, config).forward.size, 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")).v, 2);
  });

  test("a placeholder from another session is denied", async () => {
    const { handlePostToolUse, handlePreToolUse } = await import(HOOK);
    const post = handlePostToolUse(
      { session_id: "a", cwd: tmp },
      `DB_PASSWORD=${SECRET}`,
    );
    const ph = post.output.split("=")[1];
    const pre = handlePreToolUse(
      { session_id: "b", cwd: tmp },
      { command: ph },
    );
    assert.match(pre.deny, /unknown placeholder/);
  });

  test("pre denies an input that has only an old __VG_ placeholder", async () => {
    const { handlePreToolUse } = await import(HOOK);
    const legacy = ["__VG", "PASSWORD_VALUE_0123456789ab__"].join("_");
    const pre = handlePreToolUse(
      { session_id: "legacy", cwd: tmp },
      { command: `psql -p '${legacy}'` },
    );
    assert.match(pre.deny, /unknown placeholder/);
  });

  test("the default state dir is in the home folder", () => {
    const home = path.join(tmp, "home");
    fs.mkdirSync(home);
    const childEnv = { ...env, HOME: home };
    delete childEnv.SECRETMASK_STATE_DIR;
    delete childEnv.XDG_CACHE_HOME;
    delete childEnv.XDG_DATA_HOME;
    const r = spawnSync(process.execPath, [CLAUDE, "post"], {
      input: JSON.stringify({
        session_id: "default-dir",
        cwd: tmp,
        tool_response: `DB_PASSWORD=${SECRET}`,
      }),
      env: childEnv,
      encoding: "utf8",
    });
    assert.equal(r.status, 0, r.stderr);
    const dir = path.join(home, ".cache", "agent-guards", "secretmask");
    assert.equal(fs.readdirSync(dir).length, 1);
    assert.equal(fs.statSync(dir).mode & 0o077, 0);
  });

  test("parallel post hooks keep all mappings", async () => {
    const raw = { session_id: "par", cwd: tmp, tool_name: "Bash" };
    const values = Array.from(
      { length: 6 },
      (_, i) => `DB_PASSWORD=parallel-secret-${i}`,
    );
    const { spawn } = await import("node:child_process");
    const outs = await Promise.all(
      values.map(
        (v) =>
          new Promise((resolve) => {
            const p = spawn(process.execPath, [CLAUDE, "post"], { env });
            let out = "";
            p.stdout.on("data", (d) => (out += d));
            p.on("close", () => resolve(JSON.parse(out)));
            p.stdin.end(
              JSON.stringify({ ...raw, tool_response: { stdout: v } }),
            );
          }),
      ),
    );
    const { handlePreToolUse } = await import(HOOK);
    const all = outs
      .map((o) => o.hookSpecificOutput.updatedToolOutput.stdout)
      .join("\n");
    const pre = handlePreToolUse(raw, { command: all });
    assert.equal(pre.input.command, values.join("\n"));
  });
});
