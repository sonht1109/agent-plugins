// Render the config lines. Ported from pi-footer src/render.ts.
import { applyColors, visibleWidth } from "./colors.mjs";
import { separatorText } from "./separators.mjs";
import { renderValue } from "./widgets/spec.mjs";
import { widgetSpec } from "./widgets/registry.mjs";

function renderWidget(widget, data, ctx) {
  const spec = widgetSpec(widget.type);
  if (!spec || spec.noData) return "";
  if (spec.git && data.git?.hidden) return "";
  try {
    const put = (value, overrides) => renderValue(spec, widget.options, ctx, value, overrides);
    return spec.render(data, widget.options, put) ?? "";
  } catch {
    return "";
  }
}

function joinSegments(entries, config, colorLevel) {
  const segments = entries.filter((entry) => entry.segment.length > 0);
  if (segments.length === 0) return "";
  const gap = applyColors(separatorText(config.separator), config.separatorFg, config.separatorBg, false, colorLevel);
  let output = segments[0].segment;
  for (let i = 1; i < segments.length; i += 1) {
    if (segments[i - 1].type !== "separator" && segments[i].type !== "separator") output += gap;
    output += segments[i].segment;
  }
  return output;
}

function lineWidth(config, width) {
  if (!width) return undefined;
  return config.terminal.widthMode === "full-minus-40" ? Math.max(1, width - 40) : width;
}

function renderLine(line, config, data, ctx, width) {
  const rendered = line
    .filter((widget) => widget.enabled)
    .map((widget) => ({ type: widget.type, segment: renderWidget(widget, data, ctx) }));

  const flex = rendered.findIndex((entry) => entry.type === "flex-separator");
  if (flex === -1) return joinSegments(rendered, config, ctx.colorLevel);

  const left = joinSegments(rendered.slice(0, flex), config, ctx.colorLevel);
  const right = joinSegments(rendered.slice(flex + 1), config, ctx.colorLevel);
  if (!right) return left;
  if (!left) return right;
  const spaces = width ? Math.max(1, width - visibleWidth(left) - visibleWidth(right)) : 1;
  return `${left}${" ".repeat(spaces)}${right}`;
}

/**
 * The output lines. A line with no visible widget is not included.
 * `width` is the terminal width, or undefined when it is not known.
 */
export function renderLines(config, data, { width, colorLevel = config.terminal.colorLevel } = {}) {
  if (!config.enabled) return [];
  const ctx = { minimalist: config.minimalist, colorLevel };
  const effective = lineWidth(config, width);
  return config.lines
    .map((line) => renderLine(line, config, data, ctx, effective))
    .filter((line) => line.trim().length > 0);
}
