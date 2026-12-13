// Change an ANSI colored line into parts with hex colors.
// OpenCode draws text with its own renderer and does not read ANSI codes.

// The 16 base colors, from the VS Code terminal themes. They are easy to read on a dark or a light background.
const PALETTES = {
  dark: [
    "#000000",
    "#cd3131",
    "#0dbc79",
    "#e5e510",
    "#2472c8",
    "#bc3fbc",
    "#11a8cd",
    "#e5e5e5",
    "#666666",
    "#f14c4c",
    "#23d18b",
    "#f5f543",
    "#3b8eea",
    "#d670d6",
    "#29b8db",
    "#ffffff",
  ],
  light: [
    "#000000",
    "#cd3131",
    "#00bc00",
    "#949800",
    "#0451a5",
    "#bc05bc",
    "#0598bc",
    "#555555",
    "#666666",
    "#cd3131",
    "#14ce14",
    "#b5ba00",
    "#0451a5",
    "#bc05bc",
    "#0598bc",
    "#a5a5a5",
  ],
};
const CUBE = [0, 95, 135, 175, 215, 255];

const hex = (r, g, b) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/** The hex color of an ANSI 256 color code. `base` gives the first 16 colors. */
export function ansi256Hex(code, base = PALETTES.dark) {
  if (code < 16) return base[code];
  if (code < 232) {
    const n = code - 16;
    return hex(CUBE[Math.floor(n / 36)], CUBE[Math.floor(n / 6) % 6], CUBE[n % 6]);
  }
  const level = 8 + (code - 232) * 10;
  return hex(level, level, level);
}

// Reads one extended color (38;5;n or 38;2;r;g;b). Returns the color and the next index.
function extendedColor(codes, i, base) {
  if (codes[i + 1] === 5 && codes[i + 2] >= 0 && codes[i + 2] <= 255) return [ansi256Hex(codes[i + 2], base), i + 3];
  if (codes[i + 1] === 2 && codes.length >= i + 5) {
    const rgb = codes.slice(i + 2, i + 5).map((v) => Math.min(255, Math.max(0, v)));
    return [hex(...rgb), i + 5];
  }
  return [undefined, i + 1];
}

function applySgr(style, params, base) {
  const codes = params === "" ? [0] : params.split(";").map((p) => (p === "" ? 0 : Number(p)));
  let i = 0;
  while (i < codes.length) {
    const c = codes[i];
    if (c === 0) Object.assign(style, { fg: undefined, bg: undefined, bold: false });
    else if (c === 1) style.bold = true;
    else if (c === 22) style.bold = false;
    else if (c >= 30 && c <= 37) style.fg = base[c - 30];
    else if (c >= 90 && c <= 97) style.fg = base[c - 90 + 8];
    else if (c === 39) style.fg = undefined;
    else if (c >= 40 && c <= 47) style.bg = base[c - 40];
    else if (c >= 100 && c <= 107) style.bg = base[c - 100 + 8];
    else if (c === 49) style.bg = undefined;
    else if (c === 38 || c === 48) {
      const [color, next] = extendedColor(codes, i, base);
      if (c === 38) style.fg = color;
      else style.bg = color;
      i = next;
      continue;
    }
    i += 1;
  }
}

const SGR = /\x1b\[([0-9;]*)m/g;
const OTHER_ESCAPES = /\x1b\[[0-?]*[ -/]*[@-~]/g;

/**
 * The parts of one line: `{ text, fg, bg, bold }`. `fg` and `bg` are hex colors, or undefined
 * for the default color. Escape codes that are not colors are removed.
 * `mode` ("dark" or "light") selects the 16 base colors for the background of the tool.
 */
export function ansiSegments(line, mode = "dark") {
  const base = PALETTES[mode] ?? PALETTES.dark;
  const parts = [];
  const style = { fg: undefined, bg: undefined, bold: false };
  const push = (text) => {
    const clean = text.replace(OTHER_ESCAPES, "");
    if (!clean) return;
    const last = parts.at(-1);
    if (last && last.fg === style.fg && last.bg === style.bg && last.bold === style.bold) last.text += clean;
    else parts.push({ text: clean, ...style });
  };
  let at = 0;
  for (const match of line.matchAll(SGR)) {
    push(line.slice(at, match.index));
    applySgr(style, match[1], base);
    at = match.index + match[0].length;
  }
  push(line.slice(at));
  return parts;
}
