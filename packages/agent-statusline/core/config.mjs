// Load the config file. The format is the pi-footer format, version 1.
// Ported from pi-footer src/config.ts.
import * as fs from "node:fs";
import { COLOR_LEVELS, normalizeColor } from "./colors.mjs";
import { SEPARATORS } from "./separators.mjs";
import { sanitizeOptions } from "./widgets/spec.mjs";
import { widgetSpec } from "./widgets/registry.mjs";

export const WIDTH_MODES = ["full", "full-minus-40"];
export const DEFAULT_PRESET = "default";

let presets;

export function loadPresets() {
  presets ??= JSON.parse(fs.readFileSync(new URL("./presets.json", import.meta.url), "utf8"));
  return presets;
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function newId(type) {
  return `${type}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function presetLines(name) {
  const preset = loadPresets()[name] ?? loadPresets()[DEFAULT_PRESET];
  return preset.lines.map((line) =>
    line.map((w) => ({
      id: newId(w.type),
      type: w.type,
      enabled: true,
      options: sanitizeOptions(widgetSpec(w.type), w.options),
    })),
  );
}

/** A full config for a preset, ready to save. */
export function presetConfig(name = DEFAULT_PRESET) {
  const preset = loadPresets()[name] ?? loadPresets()[DEFAULT_PRESET];
  return {
    version: 1,
    enabled: true,
    preset: name,
    lines: presetLines(name),
    separator: preset.separator ?? "dot",
    separatorFg: "default",
    separatorBg: "default",
    iconMode: "nerd",
    minimalist: false,
    terminal: { widthMode: "full", colorLevel: "ansi256" },
  };
}

/**
 * One widget entry with valid values. `item` must be a record with a string `type`.
 * Returns undefined for an unknown type.
 */
/**
 * The pi row with the statuses of other extensions. The format is the pi-footer format.
 * `enabled` is an addition. pi-footer has no way to turn the row off.
 */
function normalizeStatusRow(value) {
  const row = isRecord(value) ? value : {};
  const keys = Array.isArray(row.hiddenKeys) ? row.hiddenKeys.filter((key) => typeof key === "string" && key) : [];
  return {
    enabled: typeof row.enabled === "boolean" ? row.enabled : true,
    hiddenKeys: [...new Set(keys)].sort(),
  };
}

export function normalizeWidget(item) {
  const spec = widgetSpec(item.type);
  if (!spec) return undefined;
  return {
    id: typeof item.id === "string" && item.id ? item.id : newId(item.type),
    type: item.type,
    enabled: typeof item.enabled === "boolean" ? item.enabled : true,
    options: sanitizeOptions(spec, isRecord(item.options) ? item.options : {}),
  };
}

function normalizeLines(value, unknownTypes) {
  return value.map((line) => {
    if (!Array.isArray(line)) return [];
    const widgets = [];
    for (const item of line) {
      if (!isRecord(item) || typeof item.type !== "string") continue;
      const widget = normalizeWidget(item);
      if (widget) widgets.push(widget);
      else unknownTypes.push(item.type);
    }
    return widgets;
  });
}

/**
 * Change any input into a valid config. Values that are not valid get defaults.
 * `unknownTypes` lists the widget types that were skipped.
 */
export function normalizeConfig(input) {
  if (!isRecord(input)) return { ...presetConfig(), extensionStatusRow: normalizeStatusRow(), unknownTypes: [] };
  const preset = typeof input.preset === "string" ? input.preset : DEFAULT_PRESET;
  const presetSeparator = loadPresets()[preset]?.separator;
  const unknownTypes = [];
  const terminal = isRecord(input.terminal) ? input.terminal : {};
  return {
    version: 1,
    enabled: typeof input.enabled === "boolean" ? input.enabled : true,
    preset,
    lines: Array.isArray(input.lines) ? normalizeLines(input.lines, unknownTypes) : presetLines(preset),
    separator: SEPARATORS.includes(input.separator) ? input.separator : (presetSeparator ?? "dot"),
    separatorFg: normalizeColor(input.separatorFg) ?? "default",
    separatorBg: normalizeColor(input.separatorBg) ?? "default",
    iconMode: typeof input.iconMode === "string" ? input.iconMode : "nerd",
    minimalist: typeof input.minimalist === "boolean" ? input.minimalist : false,
    terminal: {
      widthMode: WIDTH_MODES.includes(terminal.widthMode) ? terminal.widthMode : "full",
      colorLevel: COLOR_LEVELS.includes(terminal.colorLevel) ? terminal.colorLevel : "ansi256",
    },
    extensionStatusRow: normalizeStatusRow(input.extensionStatusRow),
    unknownTypes,
  };
}

/**
 * Read the config file. A missing file gives the default preset.
 * A file that cannot be read or parsed also gives the default preset, with `error` set.
 */
export function loadConfig(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return { config: normalizeConfig(undefined), source: "default" };
    return {
      config: normalizeConfig(undefined),
      source: "default",
      error: `${err.code ?? "ERROR"}: cannot read ${file}`,
    };
  }
  try {
    return { config: normalizeConfig(JSON.parse(text)), source: "file" };
  } catch (err) {
    return { config: normalizeConfig(undefined), source: "default", error: `bad JSON in ${file}: ${err.message}` };
  }
}

/** The git commands that the enabled widgets need. */
export function gitCommandsFor(config) {
  const needed = new Set();
  for (const line of config.lines) {
    for (const widget of line) {
      if (!widget.enabled) continue;
      for (const cmd of widgetSpec(widget.type)?.git ?? []) needed.add(cmd);
    }
  }
  return [...needed];
}

/** True when any enabled widget needs the GitHub Copilot account quota. */
export function needsCopilotQuota(config) {
  return config.lines.some((line) => line.some((w) => w.enabled && widgetSpec(w.type)?.copilotQuota));
}
