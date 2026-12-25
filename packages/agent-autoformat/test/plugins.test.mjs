// Run: node --experimental-strip-types --test test/plugins.test.mjs
// Tests the OpenCode 2 plugin and the Pi extension with fake host APIs.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { ROOT, makeRepo, tempDir } from "./helpers.mjs";

const tmp = tempDir();
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const repo = makeRepo(tmp);
fs.writeFileSync(path.join(repo, ".prettierrc"), "{}\n");
process.env.AGENT_AUTOFORMAT_CACHE_DIR = path.join(tmp, "cache");
process.env.PRETTIER_LOG = path.join(tmp, "prettier.log");

const read = (file) => fs.readFileSync(file, "utf8");
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

test("OpenCode 2: record on edit, format on commit and on execution end", async () => {
  const plugin = (await load("adapters/opencode/index.ts")).default;
  assert.equal(plugin.id, "agent-autoformat");
  const hooks = {};
  let end;
  const ended = new Promise((resolve) => (end = resolve));
  let cleanup;
  cleanup = await plugin.setup({
    location: { directory: repo },
    tool: { hook: async (name, callback) => (hooks[name] = callback) },
    event: {
      async *subscribe({ types }) {
        await ended;
        for (const type of types) yield { type, data: { sessionID: "s" } };
      },
    },
  });

  const file = path.join(repo, "src/oc.js");
  fs.writeFileSync(file, 'a = "x"\n');
  await hooks["execute.after"]({
    tool: "edit",
    sessionID: "s",
    status: "completed",
    input: { path: file },
  });
  assert.equal(read(file), 'a = "x"\n', "an edit must not format");

  await hooks["execute.before"]({
    tool: "shell",
    sessionID: "s",
    input: { command: "git commit -m x" },
  });
  assert.equal(read(file), "a = 'x'\n", "the commit must format");

  fs.writeFileSync(file, 'a = "z"\n');
  await hooks["execute.after"]({
    tool: "edit",
    sessionID: "s",
    status: "completed",
    input: { path: file },
  });
  end();
  await cleanup();
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(read(file), "a = 'z'\n", "the end of the session must format");
});

test("Pi: record on tool_result, format on agent_settled and session_shutdown", async () => {
  const extension = (await load("adapters/pi/index.ts")).default;
  const handlers = {};
  extension({
    on: (name, callback) => {
      handlers[name] = callback;
    },
  });
  assert.ok(
    handlers.tool_result && handlers.tool_call && handlers.agent_settled,
  );

  const ctx = {
    cwd: repo,
    sessionManager: { getSessionId: () => "pi-session" },
  };
  const file = path.join(repo, "src/pi.js");
  fs.writeFileSync(file, 'a = "p"\n');
  await handlers.tool_result({ toolName: "edit", input: { path: file } }, ctx);
  assert.equal(read(file), 'a = "p"\n', "an edit must not format");

  await handlers.tool_call(
    { toolName: "bash", input: { command: "git commit -m x" } },
    ctx,
  );
  assert.equal(read(file), "a = 'p'\n", "the commit must format");

  fs.writeFileSync(file, 'a = "q"\n');
  await handlers.tool_result({ toolName: "write", input: { path: file } }, ctx);
  await handlers.agent_settled({}, ctx);
  assert.equal(read(file), "a = 'q'\n", "the settled turn must format");
});
