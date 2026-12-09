// Run: node --experimental-strip-types --test test/adapters/opencode.test.ts
// Calls the OpenCode plugin hooks with fake input and output objects.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { AgentGuards } from "../../adapters/opencode/index.ts";
import { MASKED_SECRETS_RULE } from "../../core/rule.mjs";

const SECRET = "S3cr3tP4ssw0rd123";
const PLACEHOLDER = /__SECRET_[A-Z0-9_]+?_[0-9a-f]{12}__/;
const LEGACY = ["__VG", "PASSWORD_VALUE_0123456789ab__"].join("_");

let tmp: string;
let project: string;
let hooks: any;
const saved: Record<string, string | undefined> = {};
const ENV = ["AGENT_GUARDS_CONFIG_DIR", "SECRETMASK_CONFIG", "SECRETMASK_STATE_DIR"];

before(() => {
  tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "agent-guards-opencode-"));
  project = path.join(tmp, "project");
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, ".env"), "x\n");
  fs.writeFileSync(path.join(tmp, "config.json"), "{}");
  for (const name of ENV) saved[name] = process.env[name];
  process.env.AGENT_GUARDS_CONFIG_DIR = path.join(tmp, "config");
  process.env.SECRETMASK_CONFIG = path.join(tmp, "config.json");
  process.env.SECRETMASK_STATE_DIR = path.join(tmp, "state");
});

after(() => {
  for (const name of ENV) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

beforeEach(async () => {
  hooks = await AgentGuards({ directory: project } as any);
});

const before_ = (tool: string, args: any, sessionID: any = "s1") => {
  const output = { args };
  return hooks["tool.execute.before"]({ tool, sessionID, callID: "c" }, output).then(
    () => output,
  );
};

/** Masks a tool output in the history and returns the placeholder. */
async function maskHistory(sessionID = "s1") {
  const messages = [
    {
      info: { sessionID },
      parts: [
        { id: "p1", type: "text", text: `my password=${SECRET}` },
        {
          id: "p2",
          type: "tool",
          state: { input: { command: "cat .env" }, output: `DB_PASSWORD=${SECRET}` },
        },
      ],
    },
  ];
  await hooks["experimental.chat.messages.transform"]({}, { messages });
  const [text, tool] = messages[0].parts as any[];
  assert.doesNotMatch(text.text, new RegExp(SECRET));
  assert.doesNotMatch(tool.state.output, new RegExp(SECRET));
  const ph = tool.state.output.split("=")[1];
  assert.match(ph, PLACEHOLDER);
  return ph;
}

test("tool.execute.before blocks a protected path", async () => {
  await assert.rejects(before_("read", { filePath: ".env" }), /^Error: agentignore:/);
  await assert.rejects(before_("bash", { command: "cat .env" }), /agentignore:/);
  await before_("read", { filePath: "README.md" });
});

test("history is masked; a placeholder in tool args and in the reply is restored", async () => {
  const ph = await maskHistory();
  const out = await before_("bash", { command: `echo ${ph}` });
  assert.deepEqual(out.args, { command: `echo ${SECRET}` });

  const reply = { text: `The value is ${ph}` };
  await hooks["experimental.text.complete"]({ sessionID: "s1" }, reply);
  assert.equal(reply.text, `The value is ${SECRET}`);
});

test("an unknown or old placeholder stops the tool", async () => {
  const ph = await maskHistory();
  await assert.rejects(before_("bash", { command: ph }, "other"), /unknown placeholder/);
  await assert.rejects(before_("bash", { command: LEGACY }), /unknown placeholder/);
});

test("the system prompt gets the rule one time", async () => {
  const output = { system: ["base"] };
  await hooks["experimental.chat.system.transform"]({ model: {} }, output);
  await hooks["experimental.chat.system.transform"]({ model: {} }, output);
  assert.deepEqual(output.system, ["base", MASKED_SECRETS_RULE]);
});

test("handler errors: agentignore allows the call; secretmask stops it only with a placeholder", async () => {
  const throwing = {
    get filePath(): string {
      throw new Error("boom");
    },
  };
  await before_("read", throwing);

  const badSession = {
    toString() {
      throw new Error("boom");
    },
  };
  await assert.rejects(
    before_("bash", { command: "echo __SECRET_X_0123456789ab__" }, badSession),
    /secretmask error: cannot restore placeholders/,
  );
  await before_("bash", { command: "ls" }, badSession);
});
