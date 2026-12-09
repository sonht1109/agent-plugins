// Run: node --test test/adapters/hooks.test.mjs
// Tests the Claude Code and Copilot command-hook adapters. Each tool runs the same
// table of cases end to end through stdin and stdout, plus the error paths in process.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { MASKED_SECRETS_RULE } from "../../core/rule.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SECRET = "S3cr3tP4ssw0rd123";
const PLACEHOLDER = /__SECRET_[A-Z0-9_]+?_[0-9a-f]{12}__/;
const LEGACY = ["__VG", "PASSWORD_VALUE_0123456789ab__"].join("_");

let tmp;
let project;
let env;
before(() => {
  tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "agent-guards-hooks-"));
  project = path.join(tmp, "project");
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, ".env"), "x\n");
  fs.writeFileSync(path.join(tmp, "config.json"), "{}");
  env = {
    ...process.env,
    AGENT_GUARDS_CONFIG_DIR: path.join(tmp, "config"),
    SECRETMASK_STATE_DIR: path.join(tmp, "state"),
    SECRETMASK_CONFIG: path.join(tmp, "config.json"),
  };
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function run(tool, script, args, input) {
  const r = spawnSync(process.execPath, [path.join(ROOT, "adapters", tool, script), ...args], {
    input: typeof input === "string" ? input : JSON.stringify(input),
    env,
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout) : null;
}

/** Each tool has its own input and output shape. */
const TOOLS = {
  claude: {
    raw: (id) => ({ session_id: id, cwd: project, tool_name: "Bash" }),
    blockedCall: { tool_name: "Read", tool_input: { file_path: ".env" } },
    pre: (raw, input) => ({ ...raw, tool_input: input }),
    post: (raw, command, text) => ({
      ...raw,
      tool_input: { command },
      tool_response: { stdout: text, stderr: "", interrupted: false },
    }),
    restored: (out) => out.hookSpecificOutput.updatedInput,
    masked: (out) => {
      assert.equal(out.hookSpecificOutput.hookEventName, "PostToolUse");
      const updated = out.hookSpecificOutput.updatedToolOutput;
      // The output keeps its shape.
      assert.deepEqual(Object.keys(updated), ["stdout", "stderr", "interrupted"]);
      return updated.stdout;
    },
    denied: (out) => out?.hookSpecificOutput?.permissionDecision === "deny",
    context: (out) => {
      assert.equal(out.hookSpecificOutput.hookEventName, "SessionStart");
      return out.hookSpecificOutput.additionalContext;
    },
  },
  copilot: {
    raw: (id) => ({ sessionId: id, cwd: project, toolName: "bash" }),
    blockedCall: { toolName: "bash", toolArgs: JSON.stringify({ command: "cat .env" }) },
    pre: (raw, input) => ({ ...raw, toolArgs: JSON.stringify(input) }),
    post: (raw, command, text) => ({
      ...raw,
      toolArgs: { command },
      toolResult: { resultType: "success", textResultForLlm: text },
    }),
    restored: (out) => {
      assert.deepEqual(out.modifiedArgs, out.hookSpecificOutput.updatedInput);
      return out.modifiedArgs;
    },
    masked: (out) => {
      assert.equal(out.modifiedResult.resultType, "success");
      return out.modifiedResult.textResultForLlm;
    },
    denied: (out) =>
      out?.permissionDecision === "deny" &&
      out?.hookSpecificOutput?.permissionDecision === "deny",
    context: (out) => {
      assert.equal(out.additionalContext, out.hookSpecificOutput.additionalContext);
      return out.additionalContext;
    },
  },
};

for (const [tool, t] of Object.entries(TOOLS)) {
  describe(`${tool} adapters`, () => {
    test("agentignore denies a protected path and allows other calls", () => {
      const out = run(tool, "agentignore.mjs", [], { ...t.raw("ai"), ...t.blockedCall });
      assert.ok(t.denied(out), JSON.stringify(out));
      assert.equal(
        run(tool, "agentignore.mjs", [], t.pre(t.raw("ai"), { command: "ls" })),
        null,
      );
      assert.equal(run(tool, "agentignore.mjs", [], "not json"), null);
    });

    test("secretmask post masks, pre restores, an unknown placeholder is denied", () => {
      const raw = t.raw(`${tool}-mask`);
      const post = (command) =>
        run(tool, "secretmask.mjs", ["post"], t.post(raw, command, `DB_PASSWORD=${SECRET}`));
      const out = post("cat .env");
      const masked = t.masked(out);
      assert.match(masked, PLACEHOLDER);
      assert.doesNotMatch(masked, new RegExp(SECRET));
      // The same call gives the same placeholder. Another call gives a new one.
      assert.equal(t.masked(post("cat .env")), masked);
      assert.notEqual(t.masked(post("cat .env.bak")), masked);

      const ph = masked.split("=")[1];
      const pre = run(tool, "secretmask.mjs", ["pre"], t.pre(raw, { command: `echo ${ph}` }));
      assert.deepEqual(t.restored(pre), { command: `echo ${SECRET}` });

      const unknown = ph.replace(/[0-9a-f]{12}__$/, "000000000000__");
      for (const command of [unknown, LEGACY]) {
        const denied = run(tool, "secretmask.mjs", ["pre"], t.pre(raw, { command }));
        assert.ok(t.denied(denied), JSON.stringify(denied));
      }
      assert.equal(run(tool, "secretmask.mjs", ["pre"], t.pre(raw, { command: "ls" })), null);
      assert.equal(run(tool, "secretmask.mjs", ["pre"], "not json"), null);
    });

    test("session start adds the masked-secrets rule", () => {
      const out = run(tool, "session-start.mjs", [], { session_id: "s", cwd: project });
      assert.equal(t.context(out), MASKED_SECRETS_RULE);
      assert.match(MASKED_SECRETS_RULE, /__SECRET_<CATEGORY>/);
    });

    test("an agentignore engine error allows the call", async () => {
      const { respond } = await import(`../../adapters/${tool}/agentignore.mjs`);
      const engine = {
        parseHookInput: () => {
          throw new Error("boom");
        },
        evaluate: () => ({ block: true, reason: "x" }),
      };
      assert.equal(await respond("{}", { engine }), null);
    });

    test("a secretmask pre error denies only a call with a placeholder", async () => {
      const { respond } = await import(`../../adapters/${tool}/secretmask.mjs`);
      const hook = {
        toolInputOf: () => {
          throw new Error("boom");
        },
        handlePreToolUse: () => {
          throw new Error("boom");
        },
        handlePostToolUse: () => {
          throw new Error("boom");
        },
      };
      const call = (command) => JSON.stringify(t.pre(t.raw("err"), { command }));
      for (const command of ["echo __SECRET_X_0123456789ab__", `echo ${LEGACY}`]) {
        const out = await respond("pre", call(command), { hook });
        assert.ok(t.denied(out), JSON.stringify(out));
      }
      assert.equal(await respond("pre", call("ls"), { hook }), null);
      const post = JSON.stringify(t.post(t.raw("err"), "cat .env", `DB_PASSWORD=${SECRET}`));
      assert.equal(await respond("post", post, { hook }), null);
    });
  });
}

test("copilot: VS Code input shape is restored and denied the same way", () => {
  const raw = { session_id: "vsc-1", cwd: project, tool_name: "run_in_terminal" };
  const post = run("copilot", "secretmask.mjs", ["post"], {
    ...raw,
    tool_result: { result_type: "success", text_result_for_llm: `DB_PASSWORD=${SECRET}` },
  });
  const ph = post.modifiedResult.textResultForLlm.split("=")[1];
  const pre = run("copilot", "secretmask.mjs", ["pre"], { ...raw, tool_input: { command: ph } });
  assert.equal(pre.hookSpecificOutput.updatedInput.command, SECRET);

  const denied = run("copilot", "secretmask.mjs", ["pre"], {
    ...raw,
    session_id: "other",
    tool_input: { command: ph },
  });
  assert.ok(TOOLS.copilot.denied(denied));
});

describe("copilot launcher", () => {
  const launcher = path.join(ROOT, "adapters/copilot/launch.sh");
  const runLauncher = (dir, args, input) =>
    spawnSync("sh", [path.join(dir, "launch.sh"), ...args], {
      input: JSON.stringify(input),
      env,
      encoding: "utf8",
    });

  test("runs the adapter from the package root in the package-root file", () => {
    const dir = path.join(tmp, "launcher-ok");
    fs.mkdirSync(dir);
    fs.copyFileSync(launcher, path.join(dir, "launch.sh"));
    fs.writeFileSync(path.join(dir, "package-root"), `${ROOT}\n`);
    const r = runLauncher(dir, ["session-start"], { sessionId: "x" });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).additionalContext, MASKED_SECRETS_RULE);
  });

  test("warns and exits 0 when the package is gone", () => {
    const dir = path.join(tmp, "launcher-missing");
    fs.mkdirSync(dir);
    fs.copyFileSync(launcher, path.join(dir, "launch.sh"));
    for (const root of [null, path.join(tmp, "no-such-package")]) {
      if (root) fs.writeFileSync(path.join(dir, "package-root"), `${root}\n`);
      const r = runLauncher(dir, ["secretmask", "pre"], { toolName: "bash" });
      assert.equal(r.status, 0);
      assert.equal(r.stdout, "");
      assert.match(r.stderr, /agent-guards: adapter not found/);
    }
  });
});
