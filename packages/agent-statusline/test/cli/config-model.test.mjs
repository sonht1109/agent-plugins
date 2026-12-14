import assert from "node:assert/strict";
import { test } from "node:test";
import { presetConfig } from "../../core/config.mjs";
import { widgetSpec, widgetTypes } from "../../core/widgets/registry.mjs";
import { WIDGET_LIST, widgetLabel } from "../../cli/ui/labels.mjs";
import {
  addLine,
  addWidget,
  applyPreset,
  backspaceField,
  changeField,
  cloneWidget,
  deleteLine,
  deleteWidget,
  globalFields,
  isDirty,
  loadModel,
  markSaved,
  moveLine,
  moveWidget,
  renderConfig,
  saveText,
  terminalFields,
  toggleWidget,
  typeIntoField,
  widgetFields,
} from "../../cli/ui/model.mjs";

const FILE = "/fake/config.json";
const w = (type, options = {}, extra = {}) => ({ id: `${type}-1`, type, enabled: true, options, ...extra });

function model(lines = [[w("model"), w("cost"), w("total-time")], [w("git-branch")]], extra = {}) {
  return loadModel(FILE, JSON.stringify({ separator: "pipe", lines, ...extra }));
}

const types = (m, line = 0) => m.config.lines[line].map((x) => (x.unknown ? `?${x.raw.type}` : x.type));
const field = (fields, id) => fields.find((f) => f.id === id);

test("config model: load keeps what the UI cannot edit", () => {
  const raw = {
    iconMode: "emoji",
    extensionStatusRow: { enabled: true },
    lines: [[w("model"), { type: "weather", options: { city: "x" } }, "bad", w("cost")], "not a line"],
  };
  const m = loadModel(FILE, JSON.stringify(raw));
  assert.deepEqual(types(m), ["model", "?weather", "cost"]);
  assert.deepEqual(m.config.lines[1], []);
  assert.equal(m.config.iconMode, "emoji");
  assert.equal(m.isNew, false);
  assert.equal(isDirty(m), false);

  const saved = JSON.parse(saveText(m));
  assert.deepEqual(saved.extensionStatusRow, { enabled: true });
  assert.deepEqual(saved.lines[0][1], { type: "weather", options: { city: "x" } });
  assert.equal("unknownTypes" in saved, false);
  assert.deepEqual(Object.keys(saved), [
    "version",
    "enabled",
    "preset",
    "lines",
    "separator",
    "separatorFg",
    "separatorBg",
    "iconMode",
    "minimalist",
    "terminal",
    "extensionStatusRow",
  ]);
  assert.deepEqual(types({ config: renderConfig(m) }), ["model", "cost"]);
});

test("config model: a missing file gives the default preset, and bad text throws", () => {
  const m = loadModel(FILE, null);
  assert.equal(m.isNew, true);
  assert.deepEqual(
    types(m),
    presetConfig().lines[0].map((x) => x.type),
  );
  assert.throws(() => loadModel(FILE, "{ bad"), /not valid JSON/);
  assert.throws(() => loadModel(FILE, "[1]"), /not a JSON object/);
});

test("config model: a saved file loads and saves to the same text", () => {
  const first = saveText(model());
  assert.equal(saveText(loadModel(FILE, first)), first);
  assert.ok(first.endsWith("}\n"));
});

test("config model: line and widget changes", () => {
  const cases = [
    ["add widget after 0", (m) => addWidget(m, 0, 0, "cwd"), 1, ["model", "cwd", "cost", "total-time"]],
    ["add unknown type", (m) => addWidget(m, 0, 0, "weather"), 0, ["model", "cost", "total-time"]],
    ["clone 1", (m) => cloneWidget(m, 0, 1), 2, ["model", "cost", "cost", "total-time"]],
    ["delete last", (m) => deleteWidget(m, 0, 2), 1, ["model", "cost"]],
    ["move 0 down", (m) => moveWidget(m, 0, 0, 1), 1, ["cost", "model", "total-time"]],
    ["move 0 up stops", (m) => moveWidget(m, 0, 0, -1), 0, ["model", "cost", "total-time"]],
    ["move last down stops", (m) => moveWidget(m, 0, 2, 1), 2, ["model", "cost", "total-time"]],
  ];
  for (const [name, change, index, expected] of cases) {
    const m = model();
    assert.equal(change(m), index, name);
    assert.deepEqual(types(m), expected, name);
  }

  const m = model();
  const clone = m.config.lines[0][2];
  cloneWidget(m, 0, 0);
  assert.notEqual(m.config.lines[0][1].id, m.config.lines[0][0].id, "a clone gets a new id");
  assert.equal(m.config.lines[0][3], clone);

  assert.equal(addLine(m, 0), 1);
  assert.equal(m.config.lines.length, 3);
  assert.equal(moveLine(m, 2, -1), 1);
  assert.deepEqual(types(m, 1), ["git-branch"]);
  assert.equal(deleteLine(m, 2), 1);
  assert.equal(m.config.lines.length, 2);
});

test("config model: toggles, and unknown widgets cannot be edited", () => {
  const m = model([[w("model"), { type: "weather" }]]);
  assert.equal(toggleWidget(m, 0, 0), true);
  assert.equal(m.config.lines[0][0].enabled, false);
  assert.equal(toggleWidget(m, 0, 0, "raw"), true);
  assert.equal(m.config.lines[0][0].options.raw, true);
  assert.equal(toggleWidget(m, 0, 1), false);
  assert.equal(cloneWidget(m, 0, 1), 1);
  assert.deepEqual(widgetFields(m.config.lines[0][1]), []);
  assert.equal(toggleWidget(model([[w("spacer")]]), 0, 0, "raw"), false, "spacer has no raw option");
});

test("config model: dirty state follows the saved text", () => {
  const m = model();
  toggleWidget(m, 0, 0);
  assert.equal(isDirty(m), true);
  toggleWidget(m, 0, 0);
  assert.equal(isDirty(m), false, "a change and its reverse");
  toggleWidget(m, 0, 0);
  const text = saveText(m);
  markSaved(m, text);
  assert.equal(isDirty(m), false);
  assert.equal(m.diskText, text);
});

test("config model: apply a preset changes lines and separator only", () => {
  const m = model(undefined, { minimalist: true });
  applyPreset(m, "powerline");
  assert.equal(m.config.preset, "powerline");
  assert.equal(m.config.separator, "none");
  assert.equal(m.config.minimalist, true);
  assert.deepEqual(
    types(m),
    presetConfig("powerline").lines[0].map((x) => x.type),
  );
});

test("config model: field edits for each kind", () => {
  const widget = model([[w("context-bar", { contextConditionalColors: true, fg: "pi:dim" })]]).config.lines[0][0];
  const fields = widgetFields(widget);
  const o = widget.options;

  const cases = [
    ["boolean", "bold", (f) => changeField(f, 1), true],
    ["choice next", "contextBarMode", (f) => changeField(f, 1), "short"],
    ["choice wraps", "contextBarMode", (f) => changeField(f, -1), "default"],
    ["number up", "contextWarningPercent", (f) => changeField(f, 1), 71],
    ["number typed", "contextWarningPercent", (f) => typeIntoField(f, "5"), 5],
    ["number restarts above max", "contextDangerPercent", (f) => typeIntoField(f, "7"), 7],
    ["number backspace", "contextDangerPercent", (f) => typeIntoField(f, "3") && backspaceField(f), 7],
    ["text typed", "icon", (f) => typeIntoField(f, "#") && typeIntoField(f, " "), "# "],
    ["text backspace", "icon", (f) => backspaceField(f), "#"],
    ["pi color kept until changed", "fg", () => true, "pi:dim"],
    ["color cycle", "fg", (f) => changeField(f, 1), "default"],
    ["ansi256 typed", "fg", (f) => typeIntoField(f, "2") && typeIntoField(f, "5"), "ansi256:25"],
    ["ansi256 stops at 255", "fg", (f) => typeIntoField(f, "6"), "ansi256:6"],
    ["ansi256 backspace to default", "fg", (f) => backspaceField(f), "default"],
  ];
  for (const [name, id, edit, expected] of cases) {
    edit(field(fields, id));
    assert.deepEqual(o[id], expected, name);
  }
  assert.equal(changeField(field(fields, "contextWarningPercent"), 0), false);
  assert.equal(typeIntoField(field(fields, "contextWarningPercent"), "x"), false);
});

test("config model: fields with no effect are hidden", () => {
  const ids = (type, options) => widgetFields(model([[w(type, options)]]).config.lines[0][0]).map((f) => f.id);
  assert.equal(ids("context", {}).includes("warningFg"), false);
  assert.equal(ids("context", { contextConditionalColors: true }).includes("warningFg"), true);
  assert.equal(ids("separator", {}).includes("text"), false);
  assert.equal(ids("separator", { separator: "custom" }).includes("text"), true);
  assert.equal(ids("git-branch", {}).includes("surroundLeft"), false);
  assert.equal(ids("git-branch", { hideWhenEmpty: true }).includes("text"), false);
  assert.equal(ids("custom-text", {}).includes("text"), true);
});

test("config model: global and terminal fields", () => {
  const m = model();
  const g = globalFields(m);
  changeField(field(g, "enabled"), 1);
  changeField(field(g, "separator"), 1);
  typeIntoField(field(g, "separatorBg"), "9");
  const t = terminalFields(m);
  changeField(field(t, "widthMode"), 1);
  changeField(field(t, "colorLevel"), -1);
  const c = m.config;
  assert.deepEqual(
    [c.enabled, c.separator, c.separatorBg, c.terminal.widthMode, c.terminal.colorLevel],
    [false, "space", "ansi256:9", "full-minus-40", "truecolor"],
  );
});

test("config labels: the add list has each non-legacy widget type, and legacy widgets keep labels", () => {
  const nonLegacy = widgetTypes().filter((t) => !widgetSpec(t)?.legacy);
  const legacy = widgetTypes().filter((t) => widgetSpec(t)?.legacy);
  assert.deepEqual(WIDGET_LIST.map((x) => x.type).sort(), nonLegacy.sort());
  assert.deepEqual(legacy.sort(), ["copilot-quota", "rate-limit-5h", "rate-limit-7d"]);
  for (const type of legacy) {
    assert.notEqual(widgetLabel(type), type, `${type} keeps a human label`);
  }
});
