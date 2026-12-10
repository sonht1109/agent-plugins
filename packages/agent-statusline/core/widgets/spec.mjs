// Shared widget parts: option defaults, option checks, and value render.
// Ported from pi-footer src/widgets/options.ts and src/widgets/instance.ts.
import { applyColors, normalizeColor } from "../colors.mjs";

const BASE_DEFAULTS = { raw: false, hideWhenEmpty: false, hideWhenZero: false, text: "-", icon: "" };

const COLOR_TEXT_PROPERTIES = new Set(["warningFg", "warningBg", "dangerFg", "dangerBg"]);

export function defaultOptions(spec) {
  const base = {};
  for (const id of spec.baseOptions) base[id] = BASE_DEFAULTS[id];
  Object.assign(base, spec.baseOptionDefaults ?? {});
  for (const property of spec.properties) base[property.id] = property.default;
  const style = spec.defaultStyle ?? {};
  if (style.fg !== undefined) base.fg = style.fg;
  if (style.bg !== undefined) base.bg = style.bg;
  if (style.bold !== undefined) base.bold = style.bold;
  return base;
}

function sanitizeBase(value, fallback) {
  if (typeof fallback === "boolean") return typeof value === "boolean" ? value : fallback;
  if (typeof fallback === "string") return typeof value === "string" ? value : fallback;
  return fallback;
}

function sanitizeProperty(property, value) {
  switch (property.kind) {
    case "boolean":
      return typeof value === "boolean" ? value : property.default;
    case "number": {
      const n = typeof value === "number" && Number.isInteger(value) ? value : property.default;
      return Math.min(property.max ?? Infinity, Math.max(property.min ?? -Infinity, n));
    }
    case "text":
      if (COLOR_TEXT_PROPERTIES.has(property.id)) return normalizeColor(value) ?? property.default;
      return typeof value === "string" ? value : property.default;
    case "choice":
      return typeof value === "string" && property.choices.includes(value) ? value : property.default;
    default:
      return property.default;
  }
}

/** Fill missing options with defaults and replace values that are not valid. */
export function sanitizeOptions(spec, input = {}) {
  if (spec.noData) return { ...input };
  const defaults = defaultOptions(spec);
  const merged = { ...defaults, ...input };
  const next = {};
  for (const id of spec.baseOptions) next[id] = sanitizeBase(merged[id], defaults[id]);
  const fg = normalizeColor(input.fg) ?? defaults.fg;
  if (fg) next.fg = fg;
  const bg = normalizeColor(input.bg) ?? defaults.bg;
  if (bg) next.bg = bg;
  next.bold = typeof merged.bold === "boolean" ? merged.bold : Boolean(defaults.bold);
  for (const property of spec.properties) next[property.id] = sanitizeProperty(property, merged[property.id]);
  return next;
}

/**
 * Render one widget value with its icon and colors.
 * Returns undefined when the widget is hidden.
 */
export function renderValue(spec, options, ctx, value, overrides = {}) {
  const raw = value ?? "";
  if (raw.length === 0 && options.hideWhenEmpty) return undefined;
  if (raw === "0" && options.hideWhenZero) return undefined;
  const display = raw.length === 0 ? (options.text ?? "-") : raw;
  const icon = spec.icon ?? "";
  let text;
  if (options.raw === true || ctx.minimalist) text = display;
  else if (options.icon) text = `${options.icon}${display}`;
  else if (icon) text = `${icon} ${display}`;
  else text = display;
  return applyColors(
    text,
    overrides.fg ?? options.fg,
    overrides.bg ?? options.bg,
    overrides.bold ?? options.bold,
    ctx.colorLevel,
  );
}

// Property builders shared by many widgets.

export const tokenFormatProperty = {
  id: "tokenFormatStyle",
  kind: "choice",
  default: "default",
  choices: ["default", "compact"],
};

export const contextColorProperties = [
  { id: "contextConditionalColors", kind: "boolean", default: false },
  { id: "contextWarningPercent", kind: "number", default: 70, min: 0, max: 100 },
  { id: "contextDangerPercent", kind: "number", default: 90, min: 0, max: 100 },
  { id: "warningFg", kind: "text", default: "yellow" },
  { id: "warningBg", kind: "text", default: "default" },
  { id: "dangerFg", kind: "text", default: "red" },
  { id: "dangerBg", kind: "text", default: "default" },
];

/** Warning or danger colors for a percent, when conditional colors are on. */
export function conditionalColors(options, percent) {
  const base = { fg: options.fg, bg: options.bg };
  if (!options.contextConditionalColors || percent === undefined) return base;
  if (percent >= options.contextDangerPercent) {
    return {
      fg: normalizeColor(options.dangerFg) ?? options.fg,
      bg: normalizeColor(options.dangerBg) ?? options.bg,
    };
  }
  if (percent >= options.contextWarningPercent) {
    return {
      fg: normalizeColor(options.warningFg) ?? options.fg,
      bg: normalizeColor(options.warningBg) ?? options.bg,
    };
  }
  return base;
}

/** A widget type that pi-footer has but Claude Code gives no data for. */
export function noDataWidget(type) {
  return { type, noData: true, baseOptions: [], properties: [], render: () => undefined };
}
