// The config UI model: load, change, and save text. No I/O.
import { COLOR_LEVELS, COLOR_NAMES, normalizeColor } from "../../core/colors.mjs";
import {
  loadPresets,
  newId,
  normalizeConfig,
  normalizeWidget,
  presetConfig,
  WIDTH_MODES,
} from "../../core/config.mjs";
import { SEPARATORS } from "../../core/separators.mjs";
import { sanitizeOptions } from "../../core/widgets/spec.mjs";
import { widgetSpec } from "../../core/widgets/registry.mjs";
import { isRecord } from "../files.mjs";
import { GLOBAL_LABELS, optionLabel, optionVisible } from "./labels.mjs";

const KNOWN_KEYS = [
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
];

const COLOR_OPTIONS = new Set(["fg", "bg", "warningFg", "warningBg", "dangerFg", "dangerBg"]);

const clone = (value) => structuredClone(value);

/**
 * Make a model from the file text. `text` is null when the file does not exist.
 * Throws an Error with a short message when the text is not a JSON object.
 */
export function loadModel(file, text) {
  let raw;
  if (text === null) {
    raw = presetConfig();
  } else {
    try {
      raw = JSON.parse(text);
    } catch (err) {
      throw new Error(`${file} is not valid JSON (${err.message})`);
    }
    if (!isRecord(raw)) throw new Error(`${file} is not a JSON object`);
  }
  const { unknownTypes, ...config } = normalizeConfig(raw);
  if (Array.isArray(raw.lines)) config.lines = loadLines(raw.lines);
  const extra = {};
  for (const [key, value] of Object.entries(raw)) if (!KNOWN_KEYS.includes(key)) extra[key] = value;
  const model = { file, diskText: text, isNew: text === null, extra, config, baseline: "", status: "" };
  model.baseline = saveText(model);
  return model;
}

/** Lines that keep widgets of unknown types as `{ unknown: true, raw }`. */
function loadLines(rawLines) {
  return rawLines.map((line) => {
    if (!Array.isArray(line)) return [];
    const widgets = [];
    for (const item of line) {
      if (!isRecord(item) || typeof item.type !== "string") continue;
      widgets.push(normalizeWidget(item) ?? { unknown: true, raw: clone(item) });
    }
    return widgets;
  });
}

/** The text to write to the config file. */
export function saveText(model) {
  const { config } = model;
  const out = {};
  for (const key of KNOWN_KEYS) {
    if (key === "lines") out.lines = config.lines.map((line) => line.map((w) => (w.unknown ? w.raw : w)));
    else out[key] = config[key];
  }
  Object.assign(out, model.extra);
  return `${JSON.stringify(out, null, 2)}\n`;
}

/** The config for the preview, without unknown widgets. */
export function renderConfig(model) {
  return { ...model.config, lines: model.config.lines.map((line) => line.filter((w) => !w.unknown)) };
}

export function isDirty(model) {
  return saveText(model) !== model.baseline;
}

/** Call after a save. */
export function markSaved(model, text) {
  model.diskText = text;
  model.baseline = text;
  model.isNew = false;
}

// Line and widget changes. Each one returns the index to select next.

const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

function move(list, index, delta) {
  const to = index + delta;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return index;
  const [item] = list.splice(index, 1);
  list.splice(to, 0, item);
  return to;
}

export function addLine(model, after) {
  const index = clamp(after + 1, 0, model.config.lines.length);
  model.config.lines.splice(index, 0, []);
  return index;
}

export function deleteLine(model, index) {
  const { lines } = model.config;
  if (index < 0 || index >= lines.length) return index;
  lines.splice(index, 1);
  return clamp(index, 0, Math.max(0, lines.length - 1));
}

export function moveLine(model, index, delta) {
  return move(model.config.lines, index, delta);
}

export function addWidget(model, lineIndex, after, type) {
  const line = model.config.lines[lineIndex];
  const widget = normalizeWidget({ type });
  if (!line || !widget) return after;
  const index = clamp(after + 1, 0, line.length);
  line.splice(index, 0, widget);
  return index;
}

export function cloneWidget(model, lineIndex, index) {
  const line = model.config.lines[lineIndex];
  const widget = line?.[index];
  if (!widget || widget.unknown) return index;
  line.splice(index + 1, 0, { ...clone(widget), id: newId(widget.type) });
  return index + 1;
}

export function deleteWidget(model, lineIndex, index) {
  const line = model.config.lines[lineIndex];
  if (!line || index < 0 || index >= line.length) return index;
  line.splice(index, 1);
  return clamp(index, 0, Math.max(0, line.length - 1));
}

export function moveWidget(model, lineIndex, index, delta) {
  const line = model.config.lines[lineIndex];
  return line ? move(line, index, delta) : index;
}

/** Toggle `enabled`, or `options.raw` when `key` is "raw". Returns false when nothing changed. */
export function toggleWidget(model, lineIndex, index, key = "enabled") {
  const widget = model.config.lines[lineIndex]?.[index];
  if (!widget || widget.unknown) return false;
  if (key === "enabled") widget.enabled = !widget.enabled;
  else if (key === "raw" && "raw" in widget.options) widget.options.raw = !widget.options.raw;
  else return false;
  return true;
}

/** Use the lines and separator of a preset. Other settings stay. */
export function applyPreset(model, name) {
  const preset = presetConfig(name);
  model.config.preset = name;
  model.config.lines = preset.lines;
  model.config.separator = preset.separator;
}

export function presetNames() {
  return Object.keys(loadPresets());
}

/** The config of the model with the lines of a preset, for the preview. */
export function withPreset(model, name) {
  const preset = presetConfig(name);
  return { ...renderConfig(model), lines: preset.lines, separator: preset.separator };
}

// Fields. A field reads and writes one value. The screens use the same field functions for all values.

function field(id, label, kind, target, key, extra = {}) {
  return {
    id,
    label,
    kind,
    ...extra,
    get: () => target[key],
    set: (value) => {
      target[key] = value;
    },
  };
}

/** The fields of a widget, in screen order. Options with no effect are left out. */
export function widgetFields(widget) {
  if (!widget || widget.unknown) return [];
  const spec = widgetSpec(widget.type);
  const o = widget.options;
  const fields = [field("enabled", optionLabel(widget.type, "enabled"), "boolean", widget, "enabled")];
  for (const id of spec.baseOptions) {
    const kind = id === "icon" || id === "text" ? "text" : "boolean";
    fields.push(field(id, optionLabel(widget.type, id), kind, o, id));
  }
  for (const p of spec.properties) {
    let kind = p.kind;
    if (COLOR_OPTIONS.has(p.id)) kind = "color";
    const extra = { min: p.min, max: p.max, choices: p.choices, fallback: p.default };
    fields.push(field(p.id, optionLabel(widget.type, p.id), kind, o, p.id, extra));
  }
  fields.push(field("fg", optionLabel(widget.type, "fg"), "color", o, "fg"));
  fields.push(field("bg", optionLabel(widget.type, "bg"), "color", o, "bg"));
  fields.push(field("bold", optionLabel(widget.type, "bold"), "boolean", o, "bold"));
  return fields.filter((f) => optionVisible(widget.type, f.id, o));
}

export function globalFields(model) {
  const c = model.config;
  return [
    field("enabled", GLOBAL_LABELS.enabled, "boolean", c, "enabled"),
    field("separator", GLOBAL_LABELS.separator, "choice", c, "separator", { choices: SEPARATORS }),
    field("separatorFg", GLOBAL_LABELS.separatorFg, "color", c, "separatorFg"),
    field("separatorBg", GLOBAL_LABELS.separatorBg, "color", c, "separatorBg"),
    field("minimalist", GLOBAL_LABELS.minimalist, "boolean", c, "minimalist"),
  ];
}

export function terminalFields(model) {
  const t = model.config.terminal;
  return [
    field("widthMode", GLOBAL_LABELS.widthMode, "choice", t, "widthMode", { choices: WIDTH_MODES }),
    field("colorLevel", GLOBAL_LABELS.colorLevel, "choice", t, "colorLevel", { choices: COLOR_LEVELS }),
  ];
}

export function fieldText(f) {
  const value = f.get();
  if (f.kind === "boolean") return value ? "on" : "off";
  if (f.kind === "text") return `'${value ?? ""}'`;
  if (value === undefined || value === "") return f.kind === "color" ? "default" : "";
  return String(value);
}

function cycle(list, value, delta) {
  const index = list.indexOf(value);
  if (index === -1) return delta > 0 ? list[0] : list[list.length - 1];
  return list[(index + delta + list.length) % list.length];
}

/** ← (-1), → (+1), or enter (+1). Returns false when nothing changed. */
export function changeField(f, delta) {
  const value = f.get();
  let next;
  if (f.kind === "boolean") next = !value;
  else if (f.kind === "choice") next = cycle(f.choices, value, delta);
  else if (f.kind === "color") next = cycle(COLOR_NAMES, value ?? "default", delta);
  else if (f.kind === "number") next = clamp((value ?? 0) + delta, f.min ?? -Infinity, f.max ?? Infinity);
  else return false;
  if (next === value) return false;
  f.set(next);
  return true;
}

/** Type one character. Text fields take any character. Number and color fields take digits. */
export function typeIntoField(f, ch) {
  const value = f.get();
  if (f.kind === "text") {
    f.set(`${value ?? ""}${ch}`);
    return true;
  }
  if (!/^[0-9]$/.test(ch)) return false;
  const digit = Number(ch);
  if (f.kind === "number") {
    const typed = (value ?? 0) * 10 + digit;
    const next = clamp(typed <= (f.max ?? Infinity) ? typed : digit, f.min ?? -Infinity, f.max ?? Infinity);
    if (next === value) return false;
    f.set(next);
    return true;
  }
  if (f.kind === "color") {
    const match = /^ansi256:(\d+)$/.exec(value ?? "");
    const typed = match ? Number(match[1]) * 10 + digit : digit;
    f.set(normalizeColor(`ansi256:${typed <= 255 ? typed : digit}`));
    return true;
  }
  return false;
}

export function backspaceField(f) {
  const value = f.get();
  if (f.kind === "text") {
    if (!value) return false;
    f.set([...value].slice(0, -1).join(""));
    return true;
  }
  if (f.kind === "number") {
    const next = clamp(Math.floor((value ?? 0) / 10), f.min ?? -Infinity, f.max ?? Infinity);
    if (next === value) return false;
    f.set(next);
    return true;
  }
  if (f.kind === "color") {
    const match = /^ansi256:(\d+)$/.exec(value ?? "");
    if (!match) return false;
    f.set(match[1].length > 1 ? `ansi256:${Number(match[1].slice(0, -1))}` : "default");
    return true;
  }
  return false;
}

/** A short summary of the options that differ from the defaults, for the widget list. */
export function widgetSummary(widget) {
  if (widget.unknown) return "cannot edit";
  const spec = widgetSpec(widget.type);
  const defaults = sanitizeOptions(spec, {});
  const parts = [];
  for (const [key, value] of Object.entries(widget.options)) {
    if (JSON.stringify(value) === JSON.stringify(defaults[key])) continue;
    if (value === true) parts.push(key);
    else if (value === false) parts.push(`no ${key}`);
    else parts.push(`${key}=${typeof value === "string" ? `'${value}'` : value}`);
  }
  return parts.join(" • ");
}
