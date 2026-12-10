import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import path from "node:path";
import { PassThrough, Writable } from "node:stream";
import { test } from "node:test";
import { recoveryFile, runConfig } from "../../cli/config.mjs";
import { previewLines } from "../../cli/preview.mjs";
import { sampleInput } from "../../cli/sample.mjs";
import { cutLine } from "../../cli/ui/frame.mjs";
import { ESCAPE_TIMEOUT_MS } from "../../cli/ui/terminal.mjs";
import { stripAnsi } from "../../core/colors.mjs";
import { buildData } from "../../core/data.mjs";
import { EMPTY_GIT } from "../../core/git.mjs";
import { statusline } from "../../core/statusline.mjs";
import { CLI, NOW, tempDir } from "../helpers.mjs";

const KEY = {
  up: "\x1b[A",
  down: "\x1b[B",
  enter: "\r",
  space: " ",
  ctrlC: "\x03",
  ctrlS: "\x13",
  esc: "\x1b",
};

const CONFIG = {
  separator: "pipe",
  lines: [
    [
      { type: "custom-text", options: { text: "hello" } },
      { type: "cost" },
      { type: "flex-separator" },
      { type: "context-bar", options: { contextBarMode: "short" } },
    ],
  ],
};

function sampleData() {
  const data = buildData(sampleInput("/work/project", NOW), {}, NOW);
  data.git = { ...EMPTY_GIT };
  return data;
}

/** Start the UI on a fake terminal. `config` is written first when given. */
async function startUi({ config, columns = 100, rows = 30, renderPreview, raw } = {}) {
  const dir = tempDir("agent-statusline-config-");
  const file = path.join(dir, "config.json");
  if (raw !== undefined) fs.writeFileSync(file, raw);
  else if (config) fs.writeFileSync(file, JSON.stringify(config, null, 2));

  const input = new PassThrough();
  input.isTTY = true;
  input.setRawMode = () => {};
  let out = "";
  const output = new Writable({
    write(chunk, _encoding, done) {
      out += chunk;
      done();
    },
  });
  Object.assign(output, { isTTY: true, columns, rows });
  let err = "";
  const errors = { write: (text) => (err += text) };
  const signals = new EventEmitter();
  const env = { AGENT_STATUSLINE_CONFIG: file, HOME: dir };
  const done = runConfig({ env, input, output, errors, signals, data: sampleData(), now: NOW, renderPreview });

  // A single Esc is sent only after the escape timeout.
  const tick = (key) => new Promise((resolve) => setTimeout(resolve, key === KEY.esc ? ESCAPE_TIMEOUT_MS + 30 : 5));
  await tick();
  return {
    dir,
    file,
    env,
    done,
    signals,
    output,
    errors: () => err,
    raw: () => out,
    async press(...keys) {
      for (const key of keys) {
        input.write(key);
        await tick(key);
      }
    },
    /** The last frame as plain text. */
    screen: () => stripAnsi(out.slice(out.lastIndexOf("\x1b[H") + 3)).replace(/\x1b\[\??[0-9;]*[A-Za-z]/g, ""),
    preview: () => {
      const text = stripAnsi(out.slice(out.lastIndexOf("\x1b[H") + 3)).split("\r\n");
      return text[text.findIndex((line) => line.includes("Preview")) + 1];
    },
    readConfig: () => JSON.parse(fs.readFileSync(file, "utf8")),
  };
}

test("config ui: toggle a widget, the preview changes, and ctrl+s saves", async () => {
  const ui = await startUi({ config: CONFIG });
  assert.match(ui.preview(), /^hello \| /);
  await ui.press(KEY.down, KEY.up, KEY.enter, KEY.enter, KEY.space);
  assert.match(ui.screen(), /Widgets \/ Line 1/);
  assert.match(ui.screen(), /Unsaved/);
  assert.doesNotMatch(ui.preview(), /hello/);

  await ui.press(KEY.ctrlS);
  assert.match(ui.screen(), /Saved/);
  const saved = ui.readConfig();
  assert.equal(saved.lines[0][0].enabled, false);
  assert.equal(saved.lines[0][0].options.text, "hello");
  await ui.press(KEY.esc);
  assert.match(ui.screen(), /Lines  Each line/);
  await ui.press(KEY.esc);
  assert.match(ui.screen(), /Main menu/);
  await ui.press(KEY.ctrlC);
  assert.equal(await ui.done, 0, "no unsaved changes after the save");
  assert.match(ui.raw(), /\x1b\[\?1049l/, "the terminal is restored");
});

test("config ui: the preview is the same as the statusline output", async () => {
  const dir = tempDir("agent-statusline-config-");
  const file = path.join(dir, "config.json");
  fs.writeFileSync(file, JSON.stringify(CONFIG));
  const env = { AGENT_STATUSLINE_CONFIG: file, HOME: dir };
  const { loadModel, renderConfig } = await import("../../cli/ui/model.mjs");
  const config = renderConfig(loadModel(file, fs.readFileSync(file, "utf8")));
  const expected = await statusline(JSON.stringify(sampleInput("/work/project", NOW)), { env, now: NOW, width: 90 });
  assert.equal(previewLines(config, sampleData(), { width: 90, env }).join("\n"), expected);
});

test("config ui: unsaved changes ask before exit", async () => {
  const discard = await startUi();
  await discard.press(KEY.enter, KEY.enter, KEY.space, "\x1b[D");
  await discard.press(KEY.ctrlC);
  assert.match(discard.screen(), /Unsaved changes/);
  await discard.press("x");
  assert.equal(await discard.done, 0);
  assert.equal(fs.existsSync(discard.file), false, "a discard writes nothing");

  const stop = await startUi();
  await stop.press(KEY.enter, KEY.enter, KEY.space, KEY.ctrlC, KEY.ctrlC);
  assert.equal(await stop.done, 130);
  assert.equal(fs.existsSync(stop.file), false);
});

test("config ui: presets, line delete, and global fields ask or change as expected", async () => {
  const ui = await startUi({ config: CONFIG });
  // Presets: the second preset, then "n" keeps the lines and "y" applies it.
  await ui.press(KEY.down, KEY.enter, KEY.down, KEY.enter);
  assert.match(ui.screen(), /Replace all lines with the preset "compact"\?/);
  await ui.press("n", KEY.enter, "y", KEY.esc);
  // Lines: add a line, delete it with no question, then delete line 1 after a question.
  await ui.press(KEY.up, KEY.enter, "a", "d", "d");
  assert.match(ui.screen(), /Delete line 1 and its 5 widget\(s\)\?/);
  await ui.press("y", KEY.esc);
  // Global: turn the statusline off.
  await ui.press(KEY.down, KEY.down, KEY.enter, KEY.enter);
  assert.match(ui.screen(), /Statusline is off/);
  await ui.press(KEY.esc, "q", "s");
  assert.equal(await ui.done, 0);
  const saved = ui.readConfig();
  assert.deepEqual([saved.preset, saved.lines, saved.enabled], ["compact", [], false]);
});

test("config ui: a small terminal shows a message until it is bigger", async () => {
  const ui = await startUi({ columns: 50, rows: 10 });
  assert.match(ui.screen(), /Terminal too small: need 60x15, now 50x10/);
  assert.doesNotMatch(ui.screen(), /Main menu/);
  Object.assign(ui.output, { columns: 80, rows: 24 });
  ui.output.emit("resize");
  assert.match(ui.screen(), /Main menu/);
  await ui.press(KEY.ctrlC);
  assert.equal(await ui.done, 0);
});

test("config ui: the file changed on disk, and a save that fails", async () => {
  const ui = await startUi({ config: CONFIG });
  await ui.press(KEY.enter, KEY.enter, KEY.space);
  fs.writeFileSync(ui.file, JSON.stringify({ lines: [] }));
  await ui.press(KEY.ctrlS);
  assert.match(ui.screen(), /The file changed on disk/);
  await ui.press(KEY.enter);
  assert.equal(ui.readConfig().lines[0][0].enabled, false, "overwrite writes the edits");

  fs.chmodSync(ui.dir, 0o500);
  try {
    await ui.press(KEY.space, KEY.ctrlS);
    assert.match(ui.screen(), /Save failed: EACCES/);
  } finally {
    fs.chmodSync(ui.dir, 0o700);
  }
  await ui.press(KEY.ctrlC, KEY.ctrlC);
  assert.equal(await ui.done, 130);
});

test("config ui: a crash or a signal writes the recovery file, and the next run shows it", async () => {
  let calls = 0;
  const renderPreview = (...args) => {
    calls += 1;
    if (calls === 4) throw new Error("boom");
    return previewLines(...args);
  };
  const crash = await startUi({ config: CONFIG, renderPreview });
  await crash.press(KEY.enter, KEY.enter, KEY.space);
  assert.equal(await crash.done, 1);
  assert.match(crash.raw(), /\x1b\[\?1049l/);
  assert.match(crash.errors(), /^agent-statusline config: error: boom\nUnsaved edits: .*config\.json\.unsaved\.json\n$/);
  const recovery = JSON.parse(fs.readFileSync(recoveryFile(crash.file), "utf8"));
  assert.equal(recovery.lines[0][0].enabled, false);

  const next = await startUi({ config: CONFIG });
  next.signals.emit("SIGTERM", "SIGTERM");
  assert.equal(await next.done, 143);
  assert.equal(fs.existsSync(recoveryFile(next.file)), false, "no recovery file without changes");

  const again = await runConfigWithFile(crash.file, crash.env);
  assert.match(again, /Unsaved edits from an earlier run/);
});

/** Start the UI on an existing file, read the first frame, and close. */
async function runConfigWithFile(file, env) {
  const input = new PassThrough();
  Object.assign(input, { isTTY: true, setRawMode: () => {} });
  let out = "";
  const output = new Writable({
    write(chunk, _encoding, done) {
      out += chunk;
      done();
    },
  });
  Object.assign(output, { isTTY: true, columns: 120, rows: 30 });
  const done = runConfig({ env, input, output, errors: { write() {} }, signals: new EventEmitter(), data: sampleData() });
  await new Promise((resolve) => setTimeout(resolve, 5));
  input.write(KEY.ctrlC);
  await done;
  return stripAnsi(out);
}

test("config command: no terminal or a bad file stops before the UI, and changes nothing", async () => {
  const dir = tempDir("agent-statusline-config-");
  const file = path.join(dir, "config.json");
  const env = { PATH: process.env.PATH, HOME: dir, AGENT_STATUSLINE_CONFIG: file };
  const r = spawnSync(process.execPath, [CLI, "config"], { env, input: "", encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /needs an interactive terminal/);
  assert.equal(fs.existsSync(file), false);

  const bad = await startUi({ raw: "{ not json" });
  assert.equal(await bad.done, 1);
  assert.match(bad.errors(), /is not valid JSON/);
  assert.match(bad.errors(), /agent-statusline init --force/);
  assert.equal(fs.readFileSync(bad.file, "utf8"), "{ not json");
  assert.equal(bad.raw(), "", "the UI did not open");
});

test("config ui: cutLine keeps ANSI codes whole", () => {
  assert.equal(cutLine("abc", 3), "abc");
  assert.equal(cutLine("\x1b[31mabcdef\x1b[39m", 4), "\x1b[31mabc\x1b[0m…");
});
