// ANSI colors. Ported from pi-footer src/colors.ts, without chalk.

export const COLOR_LEVELS = ["truecolor", "ansi256", "ansi16", "none"];

const ANSI16 = {
  default: [39, 49],
  black: [30, 40],
  red: [31, 41],
  green: [32, 42],
  yellow: [33, 43],
  blue: [34, 44],
  magenta: [35, 45],
  cyan: [36, 46],
  white: [37, 47],
  brightBlack: [90, 100],
  brightRed: [91, 101],
  brightGreen: [92, 102],
  brightYellow: [93, 103],
  brightBlue: [94, 104],
  brightMagenta: [95, 105],
  brightCyan: [96, 106],
  brightWhite: [97, 107],
};

export const COLOR_NAMES = Object.keys(ANSI16);

// Claude Code has no pi theme. Each pi theme color gets a fixed ANSI color.
export const PI_COLOR_MAP = {
  accent: "cyan",
  border: "blue",
  borderAccent: "cyan",
  borderMuted: "brightBlack",
  success: "green",
  error: "red",
  warning: "yellow",
  muted: "brightBlack",
  dim: "brightBlack",
  text: "default",
  thinkingText: "brightBlack",
  userMessageText: "default",
  customMessageText: "default",
  customMessageLabel: "magenta",
  toolTitle: "default",
  toolOutput: "brightBlack",
  toolDiffAdded: "green",
  toolDiffRemoved: "red",
  toolDiffContext: "brightBlack",
  syntaxType: "cyan",
  thinkingOff: "brightBlack",
  thinkingMinimal: "brightBlack",
  thinkingLow: "blue",
  thinkingMedium: "cyan",
  thinkingHigh: "magenta",
  thinkingXhigh: "red",
  bashMode: "yellow",
};

/** The color name when it is valid, else undefined. */
export function normalizeColor(value) {
  if (typeof value !== "string") return undefined;
  if (Object.hasOwn(ANSI16, value)) return value;
  if (value.startsWith("pi:") && Object.hasOwn(PI_COLOR_MAP, value.slice(3))) return value;
  const match = /^ansi256:([0-9]{1,3})$/.exec(value);
  if (!match) return undefined;
  const code = Number(match[1]);
  return code <= 255 ? `ansi256:${code}` : undefined;
}

function applyOne(text, color, background, level) {
  if (color.startsWith("pi:")) {
    // pi applies theme colors to the foreground only.
    if (background) return text;
    return applyOne(text, PI_COLOR_MAP[color.slice(3)] ?? "default", false, level);
  }
  if (color.startsWith("ansi256:")) {
    if (level !== "ansi256" && level !== "truecolor") return text;
    const code = Number(color.slice("ansi256:".length));
    return background ? `\x1b[48;5;${code}m${text}\x1b[49m` : `\x1b[38;5;${code}m${text}\x1b[39m`;
  }
  const codes = ANSI16[color];
  if (!codes || color === "default") return text;
  return `\x1b[${background ? codes[1] : codes[0]}m${text}\x1b[${background ? 49 : 39}m`;
}

export function applyColors(text, fg, bg, bold, level) {
  if (level === "none" || text === "") return text;
  let output = text;
  if (fg && fg !== "default") output = applyOne(output, fg, false, level);
  if (bg && bg !== "default") output = applyOne(output, bg, true, level);
  if (bold) output = `\x1b[1m${output}\x1b[22m`;
  return output;
}

const ANSI_PATTERN = new RegExp(String.raw`\x1B\[[0-?]*[ -/]*[@-~]`, "g");

export function stripAnsi(text) {
  return text.replace(ANSI_PATTERN, "");
}

/** Visible width in code points. Wide characters count as one. */
export function visibleWidth(text) {
  return [...stripAnsi(text)].length;
}
