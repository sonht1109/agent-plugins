// Run: node --experimental-strip-types --test test/adapters/opencode.test.ts
// Calls the OpenCode 1 and OpenCode 2 plugin hooks with fake input and output objects.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import plugin from "../../adapters/opencode/index.ts";
import { MASKED_SECRETS_RULE } from "../../core/rule.mjs";

const SECRET = "S3cr3tP4ssw0rd123";
const PLACEHOLDER = /__SECRET_[A-Z0-9_]+?_[0-9a-f]{12}__/;
const LEGACY = ["__VG", "PASSWORD_VALUE_0123456789ab__"].join("_");

let tmp: string;
let project: string;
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

/** The same calls for each plugin API. Each loads a new plugin. */
interface Driver {
  /** Runs the hook before a tool. Returns the tool input after the hook. */
  beforeTool(tool: "read" | "shell", input: any, sessionID?: any): Promise<any>;
  /** Masks a history with a user text and a tool output. Returns both after the mask. */
  mask(sessionID: string, text: string, output: string): Promise<{ text: string; output: string }>;
  /** Runs the system hook two times. Returns the system texts. */
  system(): Promise<string[]>;
}

const API: Record<string, () => Promise<Driver>> = {
  async "OpenCode 1"() {
    const hooks: any = await plugin.server({ directory: project });
    const names = { read: "read", shell: "bash" };
    return {
      async beforeTool(tool, input, sessionID = "s1") {
        // Rename "path" to "filePath" without a call to a getter.
        const value = Object.getOwnPropertyDescriptor(input, "path")?.value;
        const args = tool === "read" && typeof value === "string" ? { filePath: value } : input;
        const output = { args };
        await hooks["tool.execute.before"]({ tool: names[tool], sessionID, callID: "c" }, output);
        return output.args;
      },
      async mask(sessionID, text, output) {
        const parts: any[] = [
          { id: "p1", type: "text", text },
          { id: "p2", type: "tool", state: { input: { command: "cat .env" }, output } },
        ];
        await hooks["experimental.chat.messages.transform"]({}, { messages: [{ info: { sessionID }, parts }] });
        return { text: parts[0].text, output: parts[1].state.output };
      },
      async system() {
        const output = { system: ["base"] };
        for (let i = 0; i < 2; i++) await hooks["experimental.chat.system.transform"]({ model: {} }, output);
        return output.system;
      },
    };
  },

  async "OpenCode 2"() {
    const hooks: Record<string, (event: any) => Promise<void>> = {};
    const hook = (domain: string) => async (name: string, fn: any) => {
      hooks[`${domain}.${name}`] = fn;
      return { dispose: async () => {} };
    };
    await plugin.setup({ location: { directory: project }, tool: { hook: hook("tool") }, session: { hook: hook("session") } });
    assert.deepEqual(Object.keys(hooks).sort(), [
      "session.compaction",
      "session.context",
      "session.generate",
      "session.title",
      "tool.execute.before",
    ]);
    return {
      async beforeTool(tool, input, sessionID = "s1") {
        const event = { tool, sessionID, id: "c", input };
        await hooks["tool.execute.before"](event);
        return event.input;
      },
      async mask(sessionID, text, output) {
        const messages: any[] = [
          { role: "user", content: [{ type: "text", text }] },
          { role: "assistant", content: [{ type: "tool-call", id: "c1", name: "shell", input: { command: "cat .env" } }] },
          { role: "tool", content: [{ type: "tool-result", id: "c1", name: "shell", result: { type: "text", value: output } }] },
        ];
        await hooks["session.context"]({ sessionID, system: [], messages });
        return { text: messages[0].content[0].text, output: messages[2].content[0].result.value };
      },
      async system() {
        const event = { sessionID: "s1", system: [{ type: "text", text: "base" }], messages: [] };
        for (let i = 0; i < 2; i++) await hooks["session.context"](event);
        return event.system.map((p) => p.text);
      },
    };
  },
};

/** Masks a tool output in the history and returns the placeholder. */
async function maskHistory(api: Driver, sessionID = "s1") {
  const { text, output } = await api.mask(sessionID, `my password=${SECRET}`, `DB_PASSWORD=${SECRET}`);
  assert.doesNotMatch(text, new RegExp(SECRET));
  assert.doesNotMatch(output, new RegExp(SECRET));
  const ph = output.split("=")[1];
  assert.match(ph, PLACEHOLDER);
  return ph;
}

for (const [name, load] of Object.entries(API)) {
  test(`${name}: shell checks distinguish operators and patterns from paths`, async () => {
    const api = await load();
    const check = (command: string) => api.beforeTool("shell", { command });
    await check("printf '%s' 'select k.key from t k'");
    await assert.rejects(check("printf '%s' 'text' > 'k.key'"), /agentignore:/);
    await check("jq -c '.key' data.json");
    await assert.rejects(check("jq -c '.key' server.key"), /agentignore:/);
    const update = `cd ${tmp} && t=$(mktemp data.XXXXXX) && jq '.' data > $t && mv $t data`;
    await check(update);
    await assert.rejects(check(update + ` && rm -rf ${tmp}`), /agentignore:/);
    await check('python3 -c "print(6 / 2)"');
    await check("rg -n 'foo|.|bar' ../config.json");
    await assert.rejects(check("rg TODO ."), /agentignore:/);
    await assert.rejects(check('node -e "console.log(6 / 2)" /'), /agentignore:/);
  });

  test(`${name}: the hook before a tool blocks a protected path`, async () => {
    const api = await load();
    await assert.rejects(api.beforeTool("read", { path: ".env" }), /^Error: agentignore:/);
    await assert.rejects(api.beforeTool("shell", { command: "cat .env" }), /agentignore:/);
    await api.beforeTool("read", { path: "README.md" });
  });

  test(`${name}: history is masked; a placeholder in tool input is restored`, async () => {
    const api = await load();
    const ph = await maskHistory(api);
    assert.deepEqual(await api.beforeTool("shell", { command: `echo ${ph}` }), { command: `echo ${SECRET}` });
  });

  test(`${name}: an unknown or old placeholder stops the tool`, async () => {
    const api = await load();
    const ph = await maskHistory(api);
    await assert.rejects(api.beforeTool("shell", { command: ph }, "other"), /unknown placeholder/);
    await assert.rejects(api.beforeTool("shell", { command: LEGACY }), /unknown placeholder/);
  });

  test(`${name}: the system prompt gets the rule one time`, async () => {
    const api = await load();
    assert.deepEqual(await api.system(), ["base", MASKED_SECRETS_RULE]);
  });

  test(`${name}: handler errors: agentignore allows the call; secretmask stops it only with a placeholder`, async () => {
    const api = await load();
    const throwing = {
      get path(): string {
        throw new Error("boom");
      },
    };
    await api.beforeTool("read", throwing);

    const badSession = {
      toString() {
        throw new Error("boom");
      },
    };
    await assert.rejects(
      api.beforeTool("shell", { command: "echo __SECRET_X_0123456789ab__" }, badSession),
      /secretmask error: cannot restore placeholders/,
    );
    await api.beforeTool("shell", { command: "ls" }, badSession);
  });
}

test("OpenCode 1: a placeholder in the reply is restored", async () => {
  const hooks: any = await plugin.server({ directory: project });
  const parts: any[] = [{ id: "p2", type: "tool", state: { output: `DB_PASSWORD=${SECRET}` } }];
  await hooks["experimental.chat.messages.transform"]({}, { messages: [{ info: { sessionID: "s1" }, parts }] });
  const ph = parts[0].state.output.split("=")[1];
  const reply = { text: `The value is ${ph}` };
  await hooks["experimental.text.complete"]({ sessionID: "s1" }, reply);
  assert.equal(reply.text, `The value is ${SECRET}`);
});

test("OpenCode 2: the default export has the id and setup that the loader needs", () => {
  assert.equal(typeof plugin.id, "string");
  assert.equal(typeof plugin.setup, "function");
});
