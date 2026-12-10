// Frame layout for the config UI: title, preview, screen body, and hint. No I/O.
import { visibleWidth } from "../../core/colors.mjs";
import { MIN_COLUMNS, MIN_ROWS } from "./labels.mjs";
import { isTooSmall, screenView, statusLabel } from "./screens.mjs";

const MAX_PREVIEW_LINES = 6;
const RESET = "\x1b[0m";
const ANSI_AT = /\x1b\[[0-?]*[ -/]*[@-~]/y;

const bold = (text) => `\x1b[1m${text}\x1b[22m`;
const dim = (text) => `\x1b[2m${text}\x1b[22m`;
const color = (code, text) => `\x1b[${code}m${text}\x1b[39m`;

const STATUS_COLORS = { "Save failed": 31, Unsaved: 33, Saved: 32, "New file": 36 };

/** Cut `text` to `width` visible characters. ANSI codes stay whole. A cut line ends with "…". */
export function cutLine(text, width) {
  if (visibleWidth(text) <= width) return text;
  let out = "";
  let count = 0;
  let i = 0;
  while (i < text.length && count < width - 1) {
    ANSI_AT.lastIndex = i;
    const match = ANSI_AT.exec(text);
    if (match) {
      out += match[0];
      i += match[0].length;
      continue;
    }
    const ch = String.fromCodePoint(text.codePointAt(i));
    out += ch;
    count += 1;
    i += ch.length;
  }
  return `${out}${RESET}…`;
}

/** The first row to show so that `selected` is visible in `height` rows. */
export function scrollStart(count, selected, height) {
  if (count <= height) return 0;
  return Math.min(count - height, Math.max(0, selected - Math.floor(height / 2)));
}

function rule(label, width) {
  const head = label ? `── ${label} ` : "";
  return dim(`${head}${"─".repeat(Math.max(0, width - head.length))}`);
}

function previewBlock(config, lines) {
  if (!config.enabled) return [dim("Statusline is off")];
  if (lines.length === 0) return [dim("Nothing to show")];
  if (lines.length <= MAX_PREVIEW_LINES) return lines;
  return [...lines.slice(0, MAX_PREVIEW_LINES - 1), dim(`… ${lines.length - MAX_PREVIEW_LINES + 1} more line(s)`)];
}

function smallFrame(state, size) {
  const lines = [
    `Terminal too small: need ${MIN_COLUMNS}x${MIN_ROWS}, now ${size.columns}x${size.rows}.`,
    "Make it bigger, or press q to quit.",
  ];
  if (state.smallQuit) lines.push("Unsaved changes. Press s to save and quit, or x to quit without saving.");
  return lines.map((line) => cutLine(line, size.columns));
}

/**
 * The frame lines. Each line fits in `size.columns`, and there are at most `size.rows` lines.
 * `preview` is the rendered statusline for `config`.
 */
export function renderFrame(state, size, config, preview) {
  if (isTooSmall(size)) return smallFrame(state, size);
  const { columns, rows } = size;
  const label = statusLabel(state);
  const top = [
    `${bold("agent-statusline config")}  ${dim(state.model.file)}${label ? `  ${color(STATUS_COLORS[label], label)}` : ""}`,
  ];
  if (state.note) top.push(color(33, state.note));
  top.push(rule("Preview", columns), ...previewBlock(config, preview), rule("", columns));

  const view = screenView(state);
  top.push(`${bold(view.title)}  ${dim(view.help)}`);
  const body = [...view.notes.map(dim)];
  const height = Math.max(1, rows - top.length - body.length - 2);
  const start = scrollStart(view.rows.length, view.selected, height);
  view.rows.slice(start, start + height).forEach((row, offset) => {
    const mark = start + offset === view.selected ? color(36, "❯ ") : "  ";
    body.push(`${mark}${row}`);
  });

  const lines = [...top, ...body];
  while (lines.length < rows - 2) lines.push("");
  const messageColor = state.status === "save-failed" ? 31 : state.status === "saved" ? 32 : 33;
  const message = state.message ? color(messageColor, state.message) : "";
  lines.push(message, dim(view.hint));
  return lines.slice(0, rows).map((line) => cutLine(line, columns));
}
