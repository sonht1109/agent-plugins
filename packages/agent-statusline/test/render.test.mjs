import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { applyColors } from "../core/colors.mjs";
import { normalizeConfig } from "../core/config.mjs";
import { renderLines } from "../core/render.mjs";
import { BAD_INPUT, statusline } from "../core/statusline.mjs";
import { fixture, RENDER, renderConfig, ROOT, tempDir } from "./helpers.mjs";

const full = fixture("full");
const text = (value) => ({ type: "custom-text", options: { text: value } });

test("render: global separators go between widgets", () => {
  const cases = [
    ["pipe", "a | b"],
    ["dot", "a \u{2022} b"],
    ["none", "ab"],
    ["space", "a b"],
    ["dash", "a - b"],
    ["comma", "a, b"],
    ["powerline", "a \u{e0b1} b"],
  ];
  for (const [separator, expected] of cases) {
    assert.deepEqual(renderConfig(full, { separator, lines: [[text("a"), text("b")]] }), [expected], separator);
  }
});

test("render: a separator widget replaces the global separator", () => {
  const sep = { type: "separator", options: { separator: "custom", text: "/" } };
  assert.deepEqual(renderConfig(full, { separator: "pipe", lines: [[text("a"), sep, text("b")]] }), ["a/b"]);
});

test("render: a spacer adds blank space", () => {
  const spacer = { type: "spacer", options: { width: 3 } };
  assert.deepEqual(renderConfig(full, { separator: "none", lines: [[text("a"), spacer, text("b")]] }), ["a   b"]);
});

test("render: a line with no visible widget is not printed, and a disabled config prints nothing", () => {
  const hidden = { type: "session-name", options: {} };
  const lines = [[hidden], [text("x")], [{ ...text("y"), enabled: false }]];
  assert.deepEqual(renderConfig(fixture("minimal"), { lines }), ["x"]);
  assert.deepEqual(renderConfig(full, { enabled: false, lines }), []);
});

test("render: flex-separator pads to the width, or uses one space when the width is not known", () => {
  const lines = [[text("ab"), { type: "flex-separator" }, text("cd")]];
  assert.deepEqual(renderConfig(full, { lines }, { width: 10 }), ["ab      cd"]);
  assert.deepEqual(renderConfig(full, { lines }), ["ab cd"]);
  const narrow = { lines, terminal: { widthMode: "full-minus-40" } };
  assert.deepEqual(renderConfig(full, narrow, { width: 50 }), ["ab      cd"]);
});

test("render: pi extension statuses show in one last row, sorted by key, without hidden keys", () => {
  const extensionStatuses = new Map([
    ["usage", "$1.20"],
    ["hidden", "x"],
    ["empty", ""],
    ["build", "ok\nnext"],
  ]);
  const lines = [[text("a")]];
  const data = { extensionStatuses };
  const config = { lines, extensionStatusRow: { hiddenKeys: ["hidden"] } };
  assert.deepEqual(renderConfig(full, config, { data }), ["a", "ok next $1.20"]);
  assert.deepEqual(renderConfig(full, { ...config, lines: [] }, { data }), ["ok next $1.20"]);
  assert.deepEqual(renderConfig(full, { lines, extensionStatusRow: { enabled: false } }, { data }), ["a"]);
  assert.deepEqual(renderConfig(full, { lines }), ["a"], "no row in tools without extension statuses");
  const themeFg = (name, value) => `<${name}>${value}`;
  const colored = renderLines(normalizeConfig({ lines: [] }), { extensionStatuses }, { colorLevel: "ansi16", themeFg });
  assert.deepEqual(colored, ["<dim>ok next x $1.20"]);
});

test("colors: each color level", () => {
  assert.equal(applyColors("a", "red", undefined, false, "ansi16"), "\x1b[31ma\x1b[39m");
  assert.equal(applyColors("a", undefined, "blue", false, "ansi16"), "\x1b[44ma\x1b[49m");
  assert.equal(applyColors("a", "ansi256:33", undefined, false, "ansi256"), "\x1b[38;5;33ma\x1b[39m");
  assert.equal(applyColors("a", undefined, "ansi256:33", false, "truecolor"), "\x1b[48;5;33ma\x1b[49m");
  assert.equal(applyColors("a", "ansi256:33", undefined, false, "ansi16"), "a");
  assert.equal(applyColors("a", "pi:dim", "pi:dim", false, "ansi16"), "\x1b[90ma\x1b[39m");
  assert.equal(applyColors("a", "default", "default", true, "ansi16"), "\x1b[1ma\x1b[22m");
  assert.equal(applyColors("a", "red", "blue", true, "none"), "a");
});

function withConfig(config) {
  const dir = tempDir();
  const file = path.join(dir, "config.json");
  fs.writeFileSync(file, typeof config === "string" ? config : JSON.stringify(config));
  return { AGENT_STATUSLINE_CONFIG: file, XDG_CACHE_HOME: path.join(dir, "cache") };
}

test("statusline: bad input gives one short line", async () => {
  const env = withConfig({ lines: [[text("x")]] });
  assert.equal(await statusline("{ nope", { env }), BAD_INPUT);
  assert.equal(await statusline("[1]", { env }), BAD_INPUT);
  assert.equal(await statusline("null", { env }), BAD_INPUT);
});

test("statusline: NO_COLOR removes colors, a bad config file gives the default preset", async () => {
  const colored = withConfig({
    lines: [[{ type: "model", options: { raw: true } }]],
    terminal: { colorLevel: "ansi16" },
  });
  const input = JSON.stringify(full);
  assert.equal(await statusline(input, { env: colored }), "\x1b[36mOpus 5.5\x1b[39m");
  assert.equal(await statusline(input, { env: { ...colored, NO_COLOR: "1" } }), "Opus 5.5");
  const bad = withConfig("{ nope");
  assert.match(await statusline(input, { env: { ...bad, NO_COLOR: "1" } }), /Opus 5\.5/);
  assert.equal(await statusline(input, { env: withConfig({ enabled: false }) }), "");
});

test("render.mjs: exits 0 and prints one line for bad input", () => {
  const r = spawnSync(process.execPath, [RENDER], { input: "garbage", encoding: "utf8", env: withConfig({}) });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, `${BAD_INPUT}\n`);
});

test("render.mjs: the render path does not load the CLI or the config UI", () => {
  const seen = new Set();
  const builtins = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = fs.readFileSync(file, "utf8");
    for (const [, spec] of source.matchAll(/(?:from\s+|import\s*\(\s*)["']([^"']+)["']/g)) {
      if (spec.startsWith(".")) walk(path.resolve(path.dirname(file), spec));
      else builtins.add(spec);
    }
  };
  walk(RENDER);
  const files = [...seen].map((file) => path.relative(ROOT, file));
  assert.ok(files.includes(path.join("core", "statusline.mjs")), "the walk follows the dynamic import");
  assert.deepEqual(
    files.filter((file) => file.startsWith(`cli${path.sep}`)),
    [],
  );
  assert.equal(builtins.has("node:readline"), false);
});
