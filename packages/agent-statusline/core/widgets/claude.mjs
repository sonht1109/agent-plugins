// Widgets for data that only Claude Code gives.
import { formatShortSpan } from "../format.mjs";
import { conditionalColors, contextColorProperties } from "./spec.mjs";

const TEXT_OPTIONS = ["raw", "hideWhenEmpty", "icon", "text"];
const HIDE_EMPTY = { hideWhenEmpty: true, text: "" };

function rateLimitWidget(type, key, label) {
  return {
    type,
    baseOptions: TEXT_OPTIONS,
    baseOptionDefaults: HIDE_EMPTY,
    properties: [{ id: "showReset", kind: "boolean", default: true }, ...contextColorProperties],
    icon: "\u{f0e4}",
    defaultStyle: { fg: "yellow", bg: "default", bold: false },
    render: (d, o, put) => {
      const limit = d.rateLimits?.[key];
      const used = limit?.used_percentage;
      if (typeof used !== "number") return put("");
      const resetsAt = typeof limit.resets_at === "number" ? limit.resets_at * 1000 : undefined;
      const reset = o.showReset && resetsAt !== undefined ? ` (${formatShortSpan(resetsAt - d.now)})` : "";
      return put(`${label} ${Math.round(used)}%${reset}`, conditionalColors(o, used));
    },
  };
}

function textWidget(type, icon, fg, value, properties = []) {
  return {
    type,
    baseOptions: TEXT_OPTIONS,
    baseOptionDefaults: HIDE_EMPTY,
    properties,
    icon,
    defaultStyle: { fg, bg: "default", bold: false },
    render: (d, o, put) => put(value(d, o) ?? ""),
  };
}

export const claudeWidgets = [
  rateLimitWidget("rate-limit-5h", "five_hour", "5h"),
  rateLimitWidget("rate-limit-7d", "seven_day", "7d"),
  textWidget(
    "pr",
    "\u{f407}",
    "green",
    (d, o) => {
      if (d.pr?.number === undefined) return "";
      const state = o.showState && d.pr.review_state ? ` ${d.pr.review_state}` : "";
      return `#${d.pr.number}${state}`;
    },
    [{ id: "showState", kind: "boolean", default: true }],
  ),
  textWidget("worktree", "\u{f1bb}", "magenta", (d) => d.worktree?.name),
  textWidget("vim-mode", "\u{e62b}", "green", (d) => d.vimMode),
  textWidget("output-style", "\u{f1fc}", "cyan", (d) => d.outputStyle),
  textWidget("agent-name", "\u{f21b}", "magenta", (d) => d.agentName),
  textWidget("claude-version", "\u{f02b}", "brightBlack", (d) => d.version),
  textWidget("lines-changed", "\u{f040}", "green", (d) =>
    d.linesAdded || d.linesRemoved ? `+${d.linesAdded} -${d.linesRemoved}` : "",
  ),
];
