// Run: node --test test/adapters/hooks.test.mjs
// Tests the Claude Code, Copilot, and agy command-hook adapters. Each tool runs the same
// table of cases end to end through stdin and stdout, plus the error paths in process.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { MASKED_SECRETS_RULE } from "../../core/rule.mjs";
import { labelOutput, labels, mixedAssignments, numberedOutput, privateOutput } from "./private-output.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SECRET = "S3cr3tP4ssw0rd123";
const PLACEHOLDER = /__SECRET_[A-Z0-9_]+?_[0-9a-f]{12}__/;
const LEGACY = ["__VG", "PASSWORD_VALUE_0123456789ab__"].join("_");
const masterFile = () => path.join(env.XDG_DATA_HOME, "agent-guards/master.key");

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
    XDG_DATA_HOME: path.join(tmp, "data"),
    SECRETMASK_STATE_DIR: path.join(tmp, "state"),
    SECRETMASK_CONFIG: path.join(tmp, "config.json"),
  };
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function runRaw(tool, script, args, input) {
  const r = spawnSync(process.execPath, [path.join(ROOT, "adapters", tool, script), ...args], {
    input: typeof input === "string" ? input : JSON.stringify(input),
    env,
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

/** The parsed hook output. No output and "{}" (agy) both mean no change. */
function run(tool, script, args, input) {
  const stdout = runRaw(tool, script, args, input);
  const out = stdout ? JSON.parse(stdout) : null;
  return out && Object.keys(out).length ? out : null;
}

/** Each tool has its own input and output shape. */
const TOOLS = {
  claude: {
    raw: (id) => ({ session_id: id, cwd: project, tool_name: "Bash" }),
    fileCall: { tool_name: "Read", tool_input: { file_path: ".env" } },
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
    fileCall: { toolName: "bash", toolArgs: JSON.stringify({ command: "cat .env" }) },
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
  agy: {
    raw: (id) => ({ conversationId: id, cwd: project }),
    fileCall: { toolCall: { name: "read_file", args: { Path: ".env" } } },
    pre: (raw, input) => ({ ...raw, toolCall: { name: "run_command", args: input } }),
    post: (raw, command, text) => ({
      ...raw,
      toolCall: { name: "run_command", args: { CommandLine: command } },
      result: text,
      error: "",
    }),
    restored: (out) => out.overwrite,
    masked: (out) => {
      // agy rejects an output with an unknown key.
      assert.deepEqual(Object.keys(out), ["overwriteResult"]);
      return out.overwriteResult;
    },
    denied: (out) => out?.decision === "deny" && typeof out.reason === "string",
    context: (out) => out.injectSteps[0].systemMessage.systemMessage,
  },
};

for (const [tool, t] of Object.entries(TOOLS)) {
  describe(`${tool} adapters`, () => {
    test("only the compound credential field is masked", () => {
      const post = t.post(t.raw(tool + "-mixed"), "read", mixedAssignments);
      const text = t.masked(run(tool, "secretmask.mjs", ["post"], post));
      assert.ok(text.startsWith(labels + " access_token="));
      assert.match(text, PLACEHOLDER);
    });

    test("bare and dotted fields alone do not rewrite a tool result", () => {
      const post = t.post(t.raw("tags"), "read", labelOutput);
      assert.equal(run(tool, "secretmask.mjs", ["post"], post), null);
    });

    test("recovers from a deleted master key without restarting the agent", () => {
      const raw = t.raw(tool + "-reset");
      const post = () => t.masked(run(tool, "secretmask.mjs", ["post"],
        t.post(raw, "read", "DB_PASSWORD=" + SECRET)));
      const pre = (command) => run(tool, "secretmask.mjs", ["pre"],
        t.pre(raw, tool === "agy" ? { CommandLine: command } : { command }));
      const old = post();
      fs.unlinkSync(masterFile());
      assert.equal(pre("ls"), null);
      assert.ok(fs.existsSync(masterFile()));
      assert.ok(t.denied(pre(old)));
      const fresh = post();
      assert.notEqual(fresh, old);
      assert.ok(Object.values(t.restored(pre(fresh))).includes("DB_PASSWORD=" + SECRET));
    });

    test("omits config and session dumps", () => {
      for (const [json, expected] of [...privateOutput, ...numberedOutput]) {
        const post = t.post(t.raw("private"), "read", json);
        assert.equal(t.masked(run(tool, "secretmask.mjs", ["post"], post)), expected);
      }
    });

    test("file paths pass through SecretMask and obsolete hook registrations are neutral", () => {
      const call = { ...t.raw("files"), ...t.fileCall };
      assert.equal(run(tool, "secretmask.mjs", ["pre"], call), null);
      assert.equal(run(tool, "agentignore.mjs", [], call), null);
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

test("agy: no change prints {}, subagents share placeholders", () => {
  const call = (args) => ({ conversationId: "agy-cmd", cwd: tmp, toolCall: { name: "run_command", args } });
  assert.equal(runRaw("agy", "agentignore.mjs", [], call({})), "{}");
  assert.equal(runRaw("agy", "secretmask.mjs", ["pre"], call({ CommandLine: "ls" })), "{}");

  // A subagent masks with the root conversation. The parent can restore the placeholder.
  const child = { conversationId: "agy-child", rootConversationId: "agy-root", cwd: project };
  const masked = run("agy", "secretmask.mjs", ["post"], TOOLS.agy.post(child, "cat .env", `DB_PASSWORD=${SECRET}`));
  const ph = masked.overwriteResult.split("=")[1];
  const parent = { conversationId: "agy-root", rootConversationId: "agy-root", cwd: project };
  const pre = run("agy", "secretmask.mjs", ["pre"], TOOLS.agy.pre(parent, { CommandLine: `echo ${ph}` }));
  assert.deepEqual(pre, { overwrite: { CommandLine: `echo ${SECRET}` } });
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

describe("Codex command hooks", () => {
  const request = (event, fields = {}) => run("codex", "agent-guards.mjs", [], {
    hook_event_name: event, session_id: "codex-session", cwd: project, tool_name: "Bash", ...fields,
  });
  const before = (command) => request("PreToolUse", { tool_input: { command } })?.hookSpecificOutput;

  test("SessionStart injects context, empty, unknown and invalid events do nothing", () => {
    assert.deepEqual(request("SessionStart").hookSpecificOutput, {
      hookEventName: "SessionStart", additionalContext: MASKED_SECRETS_RULE,
    });
    for (const event of ["PreToolUse", "PostToolUse", "Other"]) assert.equal(request(event), null);
    assert.equal(run("codex", "agent-guards.mjs", [], "bad json"), null);
  });

  test("shell, MCP and patch calls without placeholders return no permission decision", () => {
    assert.equal(before("cat .env"), undefined);
    assert.equal(before("rg TODO ."), undefined);
    assert.equal(request("PreToolUse", { tool_name: "mcp__fs__read_file", tool_input: { path: ".env" } }), null);
    assert.equal(request("PreToolUse", {
      tool_name: "apply_patch", tool_input: { command: "*** Begin Patch\n*** Delete File: .env\n*** End Patch" },
    }), null);
  });

  test("bare fields stay readable alongside masked credentials", () => {
    const post = (tool_response) => request("PostToolUse", { tool_response });
    assert.equal(post(labelOutput), null);
    const assignments = post(mixedAssignments);
    assert.ok(assignments.reason.startsWith(labels + " access_token="));
    assert.match(assignments.reason, PLACEHOLDER);
    const mixed = post(labelOutput + "\nDB_PASSWORD=" + SECRET);
    assert.equal(mixed.decision, "block");
    assert.ok(mixed.reason.startsWith(labelOutput));
    assert.match(mixed.reason, PLACEHOLDER);
    assert.ok(!mixed.reason.includes(SECRET));
  });

  test("masked feedback replaces only changed results, placeholders round trip within one session", () => {
    const post = (tool_response) => request("PostToolUse", { tool_input: { command: "test" }, tool_response });
    for (const [json, expected] of [...privateOutput, ...numberedOutput]) assert.equal(post(json).reason, expected);
    assert.equal(post("plain text"), null);
    const masked = post(`DB_PASSWORD=${SECRET}`);
    assert.equal(masked.decision, "block");
    assert.match(masked.reason, PLACEHOLDER);
    assert.ok(!JSON.stringify(masked).includes(SECRET));
    const ph = masked.reason.split("=")[1];
    assert.deepEqual(before(`echo ${ph}`), {
      hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput: { command: `echo ${SECRET}` },
    });
    assert.equal(before(`echo ${LEGACY}`).permissionDecision, "deny");
    assert.equal(before(`cat .env && echo ${ph}`).updatedInput.command, `cat .env && echo ${SECRET}`);
    const denied = request("PreToolUse", { session_id: "other", tool_input: { command: ph } });
    assert.equal(denied.hookSpecificOutput.permissionDecision, "deny");
    const nested = post({ content: [{ type: "text", text: `DB_PASSWORD=${SECRET}` }] });
    assert.match(JSON.parse(nested.reason).content[0].text, PLACEHOLDER);
    assert.ok(!nested.reason.includes(SECRET));
    fs.unlinkSync(masterFile());
    assert.equal(before("ls"), undefined);
    assert.ok(fs.existsSync(masterFile()));
    assert.equal(before(ph).permissionDecision, "deny");
    const fresh = post(`DB_PASSWORD=${SECRET}`).reason;
    assert.notEqual(fresh, masked.reason);
    assert.equal(before(fresh).updatedInput.command, "DB_PASSWORD=" + SECRET);
  });
});
