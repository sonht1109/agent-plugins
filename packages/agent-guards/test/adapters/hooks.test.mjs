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
  agy: {
    raw: (id) => ({ conversationId: id, cwd: project }),
    blockedCall: { toolCall: { name: "read_file", args: { Path: ".env" } } },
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
    test("agentignore denies a protected path and allows other calls", () => {
      const out = run(tool, "agentignore.mjs", [], { ...t.raw("ai"), ...t.blockedCall });
      assert.ok(t.denied(out), JSON.stringify(out));
      const check = (command) => run(tool, "agentignore.mjs", [], t.pre(
        t.raw("ai"), tool === "agy" ? { CommandLine: command } : { command },
      ));
      assert.equal(check("ls"), null);
      assert.equal(check("printf '%s' 'select k.key from t k'"), null);
      assert.ok(t.denied(check("printf '%s' 'text' > 'k.key'")));
      assert.equal(check("jq -c '.key' data.json"), null);
      assert.ok(t.denied(check("jq -c '.key' server.key")));
      const update = `cd ${tmp} && t=$(mktemp data.XXXXXX) && jq '.' data > $t && mv $t data`;
      assert.equal(check(update), null);
      assert.ok(t.denied(check(update + ` && mv ${tmp} backup`)));
      assert.equal(check('python3 -c "print(6 / 2)"'), null);
      assert.equal(check("rg -n 'foo|.|bar' ../config.json"), null);
      assert.ok(t.denied(check("rg TODO .")));
      assert.ok(t.denied(check('node -e "console.log(6 / 2)" /')));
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

test("agy: run_command is checked in its Cwd, no change prints {}, subagents share placeholders", () => {
  // The rule is only in this folder. The agent cwd is its parent.
  const dir = path.join(tmp, "agy-cwd");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, ".agentignore"), "notes.txt\n");
  const call = (args) => ({ conversationId: "agy-cmd", cwd: tmp, toolCall: { name: "run_command", args } });
  const out = run("agy", "agentignore.mjs", [], call({ CommandLine: "cat notes.txt", Cwd: dir }));
  assert.ok(TOOLS.agy.denied(out), JSON.stringify(out));
  assert.equal(runRaw("agy", "agentignore.mjs", [], call({ CommandLine: "cat notes.txt" })), "{}");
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

  test("shell, MCP, multi-file patches, move destinations and the hook file are checked", () => {
    assert.equal(before("cat .env").permissionDecision, "deny");
    assert.equal(before("cat README.md"), undefined);
    assert.equal(before("printf '%s' 'select k.key from t k'"), undefined);
    assert.equal(before("printf '%s' 'text' > 'k.key'").permissionDecision, "deny");
    assert.equal(before("jq -c '.key' data.json"), undefined);
    assert.equal(before("jq -c '.key' server.key").permissionDecision, "deny");
    const update = `cd ${tmp} && t=$(mktemp data.XXXXXX) && jq '.' data > $t && mv $t data`;
    assert.equal(before(update), undefined);
    assert.equal(before(update + ` && rm -rf ${tmp}`).permissionDecision, "deny");
    assert.equal(before('python3 -c "print(6 / 2)"'), undefined);
    assert.equal(before("rg -n 'foo|.|bar' ../config.json"), undefined);
    assert.equal(before("rg TODO .").permissionDecision, "deny");
    assert.equal(before('node -e "console.log(6 / 2)" /').permissionDecision, "deny");
    const mcp = request("PreToolUse", { tool_name: "mcp__fs__read_file", tool_input: { path: ".env" } });
    assert.equal(mcp.hookSpecificOutput.permissionDecision, "deny");
    const patch = (body) => request("PreToolUse", {
      tool_name: "apply_patch", tool_input: { command: `*** Begin Patch\n${body}\n*** End Patch` },
    });
    assert.equal(patch("*** Add File: notes.txt\n+ok"), null);
    for (const header of ["*** Add File: .env", "*** Update File: .env", "*** Delete File: .env", "*** Move to: .env"]) {
      const denied = patch(`*** Update File: notes.txt\n${header}`);
      assert.equal(denied.hookSpecificOutput.permissionDecision, "deny");
    }
    const file = path.join(tmp, "codex home", "hooks.json");
    const r = spawnSync(process.execPath, [path.join(ROOT, "adapters/codex/agent-guards.mjs")], {
      input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "apply_patch",
        tool_input: { command: `*** Begin Patch\n*** Delete File: ${file}\n*** End Patch` } }),
      env: { ...env, CODEX_HOME: path.dirname(file) }, encoding: "utf8",
    });
    assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, "deny");
  });

  test("masked feedback replaces only changed results, placeholders round trip within one session", () => {
    const post = (tool_response) => request("PostToolUse", { tool_input: { command: "test" }, tool_response });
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
    assert.equal(before(`cat .env && echo ${ph}`).permissionDecision, "deny");
    const denied = request("PreToolUse", { session_id: "other", tool_input: { command: ph } });
    assert.equal(denied.hookSpecificOutput.permissionDecision, "deny");
    const nested = post({ content: [{ type: "text", text: `DB_PASSWORD=${SECRET}` }] });
    assert.match(JSON.parse(nested.reason).content[0].text, PLACEHOLDER);
    assert.ok(!nested.reason.includes(SECRET));
  });
});
