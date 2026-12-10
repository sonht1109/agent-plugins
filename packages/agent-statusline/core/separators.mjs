// Separator text. Ported from pi-footer src/separators.ts. Glyphs are Nerd Font powerline symbols.

export const SEPARATORS = ["none", "dot", "pipe", "space", "powerline", "dash", "comma"];

export const WIDGET_SEPARATORS = [
  ...SEPARATORS,
  "powerline-right",
  "powerline-right-spaced",
  "powerline-left",
  "powerline-left-spaced",
  "powerline-soft-right",
  "powerline-soft-left",
  "powerline-start",
  "powerline-end",
  "custom",
];

const RIGHT = "\u{e0b0}";
const RIGHT_SOFT = "\u{e0b1}";
const LEFT = "\u{e0b2}";
const LEFT_SOFT = "\u{e0b3}";

export function separatorText(separator) {
  if (separator === "none") return "";
  if (separator === "space") return " ";
  if (separator === "pipe") return " | ";
  if (separator === "powerline") return ` ${RIGHT_SOFT} `;
  if (separator === "dash") return " - ";
  if (separator === "comma") return ", ";
  return " \u{2022} ";
}

export function widgetSeparatorText(separator, customText) {
  if (separator === "custom") return customText;
  if (separator === "powerline" || separator === "powerline-right-spaced") return `${RIGHT} `;
  if (separator === "powerline-right") return RIGHT;
  if (separator === "powerline-left-spaced") return ` ${LEFT}`;
  if (separator === "powerline-left") return LEFT;
  if (separator === "powerline-soft-right") return RIGHT_SOFT;
  if (separator === "powerline-soft-left") return LEFT_SOFT;
  if (separator === "powerline-start") return LEFT;
  if (separator === "powerline-end") return RIGHT;
  return separatorText(separator ?? "pipe");
}
