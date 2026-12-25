// Run: node --test test/engine.test.mjs
// Tests the engine and the command adapters with a fake prettier in temp repos.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";
import { git, makeRepo, runHook, tempDir } from "./helpers.mjs";

const tmp = tempDir();
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const log = path.join(tmp, "prettier.log");
const env = {
  AGENT_AUTOFORMAT_CACHE_DIR: path.join(tmp, "cache"),
  PRETTIER_LOG: log,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@t",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@t",
};

const read = (file) => fs.readFileSync(file, "utf8");
const write = (file, text) => fs.writeFileSync(file, text);
const logText = () => (fs.existsSync(log) ? read(log) : "");
const clearLog = () => fs.rmSync(log, { force: true });

const repo = makeRepo(path.join(tmp, "repo with spaces"));
write(path.join(repo, ".prettierrc"), "{}\n");

function claude(mode, eventName, toolName, toolInput, extra = {}) {
  return runHook(
    "claude",
    mode,
    {
      session_id: "s1",
      cwd: repo,
      hook_event_name: eventName,
      tool_name: toolName,
      tool_input: toolInput,
      ...extra,
    },
    env,
  );
}
const edit = (file, text, agent) => {
  write(file, text);
  return claude(
    "record",
    "PostToolUse",
    "Edit",
    { file_path: file },
    agent ? { agent_id: agent } : {},
  );
};
const stop = () => claude("flush", "Stop", "", {});
const commit = (command) => claude("commit", "PreToolUse", "Bash", { command });
const same = (file, text, message) => assert.equal(read(file), text, message);

describe("engine", () => {
  test("an edit does not format; the end of the turn formats one time from the repo root", () => {
    edit(path.join(repo, "src/clean.js"), 'a = "y"\n');
    edit(path.join(repo, "src/clean.js"), 'a = "z"\n');
    edit(path.join(repo, "src/new.js"), 'n = "1"\n');
    same(
      path.join(repo, "src/clean.js"),
      'a = "z"\n',
      "an edit must not format",
    );
    assert.equal(logText(), "", "prettier must not run on an edit");

    const r = stop();
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "", "no output for a clean run");
    same(
      path.join(repo, "src/clean.js"),
      "a = 'z'\n",
      "a clean file is formatted",
    );
    same(path.join(repo, "src/new.js"), "n = '1'\n", "a new file is formatted");
    assert.equal(
      logText().match(/^load$/gm)?.length,
      1,
      "prettier must load one time for all files",
    );
    const formats = logText()
      .split("\n")
      .filter((l) => l.startsWith("format "));
    assert.equal(
      formats.filter(
        (l) => l === `format ${repo} ${path.join(repo, "src/new.js")}`,
      ).length,
      1,
      logText(),
    );
    assert.ok(
      formats.every((l) => l.startsWith(`format ${repo} `)),
      logText(),
    );

    clearLog();
    stop();
    assert.equal(logText(), "", "the list is empty after the flush");
  });

  test("dirty, ignored, unknown, outside, gone, and config-less files stay as they are", () => {
    clearLog();
    const plain = makeRepo(path.join(tmp, "plain"));
    const cases = [
      [path.join(repo, "src/dirty.js"), 'a = "y"\n'],
      [path.join(repo, "src/query.sql"), 'a = "y"\n'],
      [path.join(repo, "src/new.sql"), 'a = "y"\n'],
      [path.join(repo, "src/ignored.js"), 'a = "y"\n'],
      [path.join(repo, "node_modules/ignored.js"), 'a = "y"\n'],
      [path.join(plain, "src/a.js"), 'a = "y"\n'],
      [path.join(tmp, "outside.js"), 'a = "y"\n'],
    ];
    for (const [file, text] of cases) edit(file, text);
    const gone = path.join(repo, "src/gone.js");
    edit(gone, 'a = "y"\n');
    fs.rmSync(gone);

    const r = stop();
    assert.equal(r.stdout, "", "no output for skipped files");
    for (const [file, text] of cases)
      same(file, text, `${file} must not change`);
  });

  test("a subagent formats only its own files; the session end formats the rest", () => {
    edit(path.join(repo, "src/one.js"), 'a = "1"\n', "agent1");
    edit(path.join(repo, "src/two.js"), 'a = "2"\n', "agent2");
    claude("flush", "SubagentStop", "", {}, { agent_id: "agent1" });
    same(
      path.join(repo, "src/one.js"),
      "a = '1'\n",
      "the file of agent1 is formatted",
    );
    same(
      path.join(repo, "src/two.js"),
      'a = "2"\n',
      "agent2 still works on its file",
    );
    claude("flush", "SessionEnd", "", {});
    same(
      path.join(repo, "src/two.js"),
      "a = '2'\n",
      "the session end formats the rest",
    );
  });

  test("one run formats files from repos with prettier 2 and 3", () => {
    const old = makeRepo(path.join(tmp, "old"), 2);
    write(path.join(old, ".prettierrc"), "{}\n");
    edit(path.join(old, "src/a.js"), 'a = "1"\n');
    edit(path.join(repo, "src/one.js"), 'a = "3"\n');
    edit(path.join(old, "src/b.js"), 'a = "2"\n');
    const r = stop();
    assert.equal(r.stdout, "", "no output expected");
    same(path.join(old, "src/a.js"), "a = '1'\n", "prettier 2 formats");
    same(
      path.join(repo, "src/one.js"),
      "a = '3'\n",
      "prettier 3 formats in the same run",
    );
    same(
      path.join(old, "src/b.js"),
      "a = '2'\n",
      "prettier 2 formats again after another repo",
    );
  });

  test("problems give one message and do not stop the other files", () => {
    edit(path.join(repo, "src/bad.js"), 'BROKEN "1"\n');
    edit(path.join(repo, "src/one.js"), 'a = "4"\n');
    const r = stop();
    assert.match(r.stdout, /^\{"systemMessage"/);
    assert.match(r.stdout, /bad\.js/);
    assert.match(r.stdout, /SyntaxError/);
    same(
      path.join(repo, "src/one.js"),
      "a = '4'\n",
      "a bad file must not stop the others",
    );

    const prettier = path.join(repo, "node_modules/prettier");
    const moved = path.join(tmp, "prettier");
    fs.renameSync(prettier, moved);
    edit(path.join(repo, "src/clean.js"), 'a = "q"\n');
    assert.match(stop().stdout, /prettier is not installed/);
    fs.renameSync(moved, prettier);

    const bad = runHook("claude", "flush", null, env);
    assert.equal(bad.status, 0, "bad input must exit 0");
  });

  test("commit mode formats and re-stages only a fully staged file", () => {
    edit(path.join(repo, "src/clean.js"), 'a = "c"\n');
    edit(path.join(repo, "src/new.js"), 'n = "2"\n');
    git(repo, ["add", "src/clean.js", "src/new.js"]);
    fs.appendFileSync(path.join(repo, "src/new.js"), 'm = "3"\n');

    commit("git status");
    same(
      path.join(repo, "src/clean.js"),
      'a = "c"\n',
      "git status must not format",
    );

    commit("cd repo && git -C . commit -m x");
    assert.equal(
      git(repo, ["show", ":src/clean.js"]).stdout,
      "a = 'c'\n",
      "the staged file is staged again",
    );
    assert.equal(
      git(repo, ["show", ":src/new.js"]).stdout,
      'n = "2"\n',
      "a partly staged file keeps its index",
    );
  });

  test("commit detection works for the agy and codex command shapes", () => {
    const file = path.join(repo, "src/agy.js");
    write(file, 'a = "g"\n');
    const envAgy = {
      conversationId: "agy1",
      cwd: repo,
      toolCall: { name: "write_file", args: { Path: file } },
    };
    runHook("agy", "record", envAgy, env);
    same(file, 'a = "g"\n', "an agy edit does not format");
    runHook(
      "agy",
      "commit",
      {
        conversationId: "agy1",
        cwd: repo,
        toolCall: { name: "run_command", args: { CommandLine: "git status" } },
      },
      env,
    );
    same(file, 'a = "g"\n', "git status does not format");
    const r = runHook(
      "agy",
      "commit",
      {
        conversationId: "agy1",
        cwd: repo,
        toolCall: {
          name: "run_command",
          args: { CommandLine: "git commit -m x" },
        },
      },
      env,
    );
    assert.equal(r.stdout, "{}", "agy always prints {}");
    same(file, "a = 'g'\n", "an agy git commit formats");
  });
});

describe("tool payloads", () => {
  const adapters = [
    [
      "claude",
      (file) => ({
        record: {
          session_id: "t1",
          cwd: repo,
          hook_event_name: "PostToolUse",
          tool_name: "Write",
          tool_input: { file_path: file },
        },
        flush: { session_id: "t1", cwd: repo, hook_event_name: "Stop" },
      }),
    ],
    [
      "codex",
      (file) => ({
        record: {
          session_id: "t2",
          cwd: repo,
          hook_event_name: "PostToolUse",
          tool_name: "apply_patch",
          tool_input: {
            command: `*** Begin Patch\n*** Update File: ${path.relative(repo, file)}\n@@\n*** End Patch`,
          },
        },
        flush: { session_id: "t2", cwd: repo, hook_event_name: "Stop" },
      }),
    ],
    [
      "copilot",
      (file) => ({
        record: {
          sessionId: "t3",
          cwd: repo,
          toolName: "edit",
          toolArgs: JSON.stringify({ path: file }),
        },
        flush: { sessionId: "t3", cwd: repo },
      }),
    ],
    [
      "agy",
      (file) => ({
        record: {
          conversationId: "t4",
          cwd: repo,
          toolCall: { name: "write_file", args: { Path: file } },
        },
        flush: { conversationId: "t4", cwd: repo },
      }),
    ],
  ];

  for (const [tool, payloads] of adapters) {
    test(`${tool}: an edit does not format; the end of the turn formats`, () => {
      const file = path.join(repo, `src/${tool}.js`);
      write(file, 'a = "p"\n');
      const payload = payloads(file);
      const recorded = runHook(tool, "record", payload.record, env);
      assert.equal(recorded.status, 0, recorded.stderr);
      same(file, 'a = "p"\n', "an edit must not format");
      const flushed = runHook(tool, "flush", payload.flush, env);
      assert.equal(flushed.status, 0, flushed.stderr);
      same(file, "a = 'p'\n", "the end of the turn must format");
    });
  }
});
