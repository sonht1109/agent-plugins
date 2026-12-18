// Token, context, and cost widgets. Ported from pi-footer src/widgets/tokens.
// Claude Code gives the tokens of the current context, not the session total.
import { formatCount, formatPercent, formatTokenCount } from "../format.mjs";
import { conditionalColors, contextColorProperties, tokenFormatProperty } from "./spec.mjs";

const CONTEXT = "\u{f035b}";

const BAR_MODES = {
  default: { width: 32, filled: "█", empty: "░", bracketed: true, showUsage: true },
  short: { width: 10, filled: "▓", empty: "░", bracketed: false, showUsage: true },
  "short-only": { width: 10, filled: "▓", empty: "░", bracketed: false, showUsage: false },
  medium: { width: 16, filled: "█", empty: "░", bracketed: true, showUsage: true },
};

function contextBar(d, mode, style) {
  const { contextTokens: tokens, contextMaxTokens: max, contextPercent: percent } = d;
  if (tokens === undefined || !max || percent === undefined) return "?";
  const usage = `${formatTokenCount(tokens, style)}/${formatTokenCount(max, style)} (${Math.round(percent)}%)`;
  const bar = BAR_MODES[mode];
  const filled = Math.round((percent / 100) * bar.width);
  const meter = `${bar.filled.repeat(filled)}${bar.empty.repeat(Math.max(0, bar.width - filled))}`;
  const shown = bar.bracketed ? `[${meter}]` : meter;
  return bar.showUsage ? `${shown} ${usage}` : shown;
}

function contextPercentText(d, remaining) {
  if (d.contextTokens === undefined) return "?";
  if (!d.contextMaxTokens || d.contextPercent === undefined) return `${formatCount(d.contextTokens)} ctx`;
  return formatPercent(remaining ? 100 - d.contextPercent : d.contextPercent);
}

function tokenWidget(type, icon, fg, pick) {
  return {
    type,
    baseOptions: ["raw", "hideWhenZero", "icon"],
    properties: [tokenFormatProperty],
    icon,
    defaultStyle: { fg, bg: "default", bold: false },
    render: (d, o, put) => {
      const count = pick(d.tokens);
      return Number.isFinite(count) ? put(formatTokenCount(count, o.tokenFormatStyle)) : undefined;
    },
  };
}

function cacheHitRate(d, source) {
  const fromSource =
    source === "turn" ? (d.cacheHit?.turn ?? d.cacheHit?.session) : (d.cacheHit?.session ?? d.cacheHit?.turn);
  if (typeof fromSource === "number" && Number.isFinite(fromSource)) return fromSource;
  const { freshInput, cacheRead, cacheWrite } = d.tokens;
  const prompt = freshInput + cacheRead + cacheWrite;
  if (!Number.isFinite(prompt)) return undefined;
  return prompt > 0 ? (cacheRead / prompt) * 100 : 0;
}

export const tokenWidgets = [
  {
    type: "context",
    baseOptions: ["raw", "icon"],
    properties: contextColorProperties,
    icon: CONTEXT,
    defaultStyle: { fg: "blue", bg: "default", bold: false },
    render: (d, o, put) => put(contextPercentText(d, false), conditionalColors(o, d.contextPercent)),
  },
  {
    type: "context-remaining",
    baseOptions: ["raw", "icon"],
    properties: contextColorProperties,
    icon: CONTEXT,
    defaultStyle: { fg: "green", bg: "default", bold: false },
    render: (d, o, put) => put(contextPercentText(d, true), conditionalColors(o, d.contextPercent)),
  },
  {
    type: "context-length",
    baseOptions: ["raw", "hideWhenZero", "icon"],
    properties: [tokenFormatProperty, ...contextColorProperties],
    icon: CONTEXT,
    defaultStyle: { fg: "brightBlack", bg: "default", bold: false },
    render: (d, o, put) =>
      put(
        d.contextTokens === undefined ? "?" : formatTokenCount(d.contextTokens, o.tokenFormatStyle),
        conditionalColors(o, d.contextPercent),
      ),
  },
  {
    type: "context-bar",
    baseOptions: ["raw", "hideWhenEmpty", "icon", "text"],
    baseOptionDefaults: { text: "" },
    properties: [
      tokenFormatProperty,
      { id: "contextBarMode", kind: "choice", default: "default", choices: Object.keys(BAR_MODES) },
      ...contextColorProperties,
    ],
    icon: CONTEXT,
    defaultStyle: { fg: "blue", bg: "default", bold: false },
    render: (d, o, put) =>
      put(contextBar(d, o.contextBarMode, o.tokenFormatStyle), conditionalColors(o, d.contextPercent)),
  },
  {
    type: "cost",
    baseOptions: ["raw", "icon"],
    properties: [
      { id: "costFormatStyle", kind: "choice", default: "default", choices: ["default", "compact"] },
      { id: "showSubscription", kind: "boolean", default: false },
    ],
    icon: "\u{f140b}",
    defaultStyle: { fg: "green", bg: "default", bold: false },
    render: (d, o, put) => {
      if (d.costUsd === undefined && d.aiCredits !== undefined)
        return put(`${d.aiCredits.toFixed(2)} ${d.creditUnit ?? "credits"}`);
      if (d.costUsd === undefined) return undefined;
      const usd = d.costUsd;
      const cost = o.costFormatStyle === "compact" ? `$${usd.toFixed(3)}` : `$${usd.toFixed(usd < 1 ? 4 : 2)}`;
      return put(`${cost}${o.showSubscription && d.usingSubscription ? " (sub)" : ""}`);
    },
  },
  {
    type: "cache-hit-rate",
    baseOptions: ["raw", "hideWhenZero", "icon"],
    properties: [
      { id: "cacheHitSource", kind: "choice", default: "session", choices: ["session", "turn"] },
      { id: "style", kind: "choice", default: "default", choices: ["default", "compact"] },
    ],
    icon: "\u{f04ce}",
    defaultStyle: { fg: "cyan", bg: "default", bold: false },
    render: (d, o, put) => {
      const rate = cacheHitRate(d, o.cacheHitSource);
      if (rate === undefined || (rate === 0 && o.hideWhenZero)) return undefined;
      return put(`${rate.toFixed(o.style === "compact" ? 0 : 1)}%`);
    },
  },
  tokenWidget("cache-read", "\u{f01bc}", "cyan", (t) => t.cacheRead),
  tokenWidget("cache-write", "\u{f01bc}", "cyan", (t) => t.cacheWrite),
  tokenWidget("input-tokens", "\u{f030c}", "blue", (t) => t.input),
  tokenWidget("output-tokens", "\u{f09da}", "white", (t) => t.output),
  tokenWidget("total-tokens", "\u{f04f9}", "cyan", (t) => t.total ?? t.input + t.output),
  {
    type: "tokens",
    baseOptions: ["raw", "icon"],
    properties: [tokenFormatProperty],
    icon: "\u{f04f9}",
    defaultStyle: { fg: "cyan", bg: "default", bold: false },
    render: (d, o, put) => {
      if (!Number.isFinite(d.tokens.input) || !Number.isFinite(d.tokens.output)) return undefined;
      return put(
        `↑${formatTokenCount(d.tokens.input, o.tokenFormatStyle)} ↓${formatTokenCount(d.tokens.output, o.tokenFormatStyle)}`,
      );
    },
  },
];
