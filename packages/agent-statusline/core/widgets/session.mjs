// Widgets for data that only pi or OpenCode give: message counts, token speeds, tools,
// extension values, the project runtime, and the cost of each provider.
// Ported from pi-footer src/widgets. Each widget is hidden when the tool gives no data for it.
import { formatTokenCount } from "../format.mjs";
import { runtimeText } from "../runtime.mjs";
import { tokenFormatProperty } from "./spec.mjs";

const style = (fg) => ({ fg, bg: "default", bold: false });

function countWidget(type, icon, fg, count, baseOptions = ["raw", "hideWhenZero", "icon", "text"]) {
  return {
    type,
    tools: ["pi", "opencode"],
    baseOptions,
    properties: [],
    icon,
    defaultStyle: style(fg),
    render: (d, o, put) => {
      const value = d.metrics ? count(d.metrics) : undefined;
      return value === undefined ? undefined : put(String(value));
    },
  };
}

/** Tokens each minute as a rounded integer, from the first to the last message. */
function tokenSpeedValue(tokens, first, last) {
  if (!Number.isFinite(first) || !Number.isFinite(last) || last <= first || !(tokens > 0)) return 0;
  const minutes = Math.max((last - first) / 60000, 1 / 60);
  return Math.round(tokens / minutes);
}

/** Tokens each minute, from the first to the last message. */
export function tokenSpeed(tokens, first, last, tokenStyle) {
  const rate = tokenSpeedValue(tokens, first, last);
  return rate === 0 ? "0/min" : `${formatTokenCount(rate, tokenStyle)}/min`;
}

function speedWidget(type, icon, fg, pick) {
  return {
    type,
    tools: ["pi", "opencode"],
    baseOptions: ["raw", "hideWhenZero", "icon"],
    properties: [tokenFormatProperty],
    icon,
    defaultStyle: style(fg),
    render: (d, o, put) => {
      const m = d.metrics;
      if (!m) return undefined;
      const rate = tokenSpeedValue(pick(m), m.firstMs, m.lastMs);
      if (rate === 0 && o.hideWhenZero) return undefined;
      return put(rate === 0 ? "0/min" : `${formatTokenCount(rate, o.tokenFormatStyle)}/min`);
    },
  };
}

const money = (usd, compact) => (compact ? `$${usd.toFixed(3)}` : `$${usd.toFixed(usd < 1 ? 4 : 2)}`);

const GROUP_KEYS = {
  provider: (e) => e.provider || "unknown",
  model: (e) => e.model || e.provider || "unknown",
  "provider-model": (e) => `${e.provider || "unknown"}/${e.model || "unknown"}`,
};

/** The cost of each group, with the most expensive first. Groups after `maxItems` join as "other". */
export function costGroups(breakdown, groupBy = "provider", maxItems = 3) {
  const key = GROUP_KEYS[groupBy] ?? GROUP_KEYS.provider;
  const totals = new Map();
  for (const entry of breakdown) {
    if (!(entry.cost > 0)) continue;
    const name = key(entry);
    totals.set(name, (totals.get(name) ?? 0) + entry.cost);
  }
  const sorted = [...totals].map(([name, cost]) => ({ name, cost })).sort((a, b) => b.cost - a.cost);
  if (sorted.length <= maxItems) return sorted;
  const rest = sorted.slice(maxItems).reduce((sum, g) => sum + g.cost, 0);
  return [...sorted.slice(0, maxItems), { name: "other", cost: rest }];
}

export const sessionWidgets = [
  {
    type: "messages",
    tools: ["pi", "opencode"],
    baseOptions: ["raw", "icon"],
    properties: [{ id: "labelStyle", kind: "choice", default: "short", choices: ["short", "long"] }],
    icon: "\u{f0b7b}",
    defaultStyle: style("cyan"),
    render: (d, o, put) => {
      const m = d.metrics;
      if (!m) return undefined;
      if (o.labelStyle === "long")
        return put(`${m.userMessages} user · ${m.assistantMessages} asst · ${m.toolResults} tool`);
      return put(`${m.userMessages}u/${m.assistantMessages}a/${m.toolResults}t`);
    },
  },
  countWidget("user-messages", "\u{f007}", "blue", (m) => m.userMessages),
  countWidget("assistant-messages", "\u{f06a9}", "white", (m) => m.assistantMessages),
  countWidget("total-messages", "\u{f0b7b}", "cyan", (m) => m.userMessages + m.assistantMessages + m.toolResults),
  countWidget("tool-results", "\u{f0493}", "green", (m) => m.toolResults),
  countWidget("compactions", "\u{f0068}", "yellow", (m) => m.compactions, ["raw", "icon"]),
  speedWidget("input-speed", "\u{eaf4}", "brightMagenta", (m) => m.inputTokens),
  speedWidget("output-speed", "\u{eaf3}", "brightCyan", (m) => m.outputTokens),
  speedWidget("total-speed", "\u{2195}", "brightGreen", (m) => m.totalTokens),
  {
    type: "active-tools",
    tools: ["pi"],
    baseOptions: ["raw", "hideWhenZero", "icon", "text"],
    baseOptionDefaults: { hideWhenZero: true },
    properties: [],
    icon: "\u{f0493}",
    defaultStyle: style("yellow"),
    render: (d, o, put) => (d.activeToolCount === undefined ? undefined : put(String(d.activeToolCount))),
  },
  {
    type: "text-verbosity",
    tools: ["pi"],
    baseOptions: ["raw", "hideWhenEmpty", "icon", "text"],
    baseOptionDefaults: { text: "" },
    properties: [],
    icon: "\u{f027f}",
    defaultStyle: style("cyan"),
    render: (d, o, put) => put(d.textVerbosity ?? ""),
  },
  {
    // Other pi extensions set the value with pi.events.emit("pi-footer:update-widget", { widgetId, value }).
    type: "event",
    tools: ["pi"],
    baseOptions: ["raw", "hideWhenEmpty", "icon", "text"],
    baseOptionDefaults: { hideWhenEmpty: true },
    properties: [{ id: "widgetId", kind: "text", default: "" }],
    defaultStyle: style("default"),
    render: (d, o, put) => put(d.eventValues?.get(o.widgetId) ?? ""),
  },
  {
    // A status that another pi extension sets with ctx.ui.setStatus(key, text).
    type: "external-status",
    tools: ["pi"],
    baseOptions: ["raw", "hideWhenEmpty", "icon", "text"],
    baseOptionDefaults: { hideWhenEmpty: true },
    properties: [
      { id: "externalStatusKey", kind: "text", default: "" },
      { id: "trimValue", kind: "number", default: 0, min: 0, max: 10 },
    ],
    defaultStyle: style("default"),
    render: (d, o, put) => {
      const value = o.externalStatusKey ? d.extensionStatuses?.get(o.externalStatusKey) : undefined;
      return put(value ? trimStart(value, o.trimValue) : "");
    },
  },
  {
    type: "runtime",
    tools: ["pi", "opencode", "codex"],
    baseOptions: ["raw", "hideWhenEmpty", "icon", "text"],
    baseOptionDefaults: { hideWhenEmpty: true },
    properties: [
      { id: "style", kind: "choice", default: "compact", choices: ["default", "compact"] },
      { id: "displayVersion", kind: "boolean", default: true },
    ],
    // Live tools run the version command in the background. This key asks for it.
    runtime: true,
    defaultStyle: style("default"),
    render: (d, o, put) => {
      const info = d.runtime;
      if (!info) return put("");
      const fg = o.fg && o.fg !== "default" ? o.fg : info.color;
      return put(runtimeText(info, o.displayVersion, o.style), { fg, icon: info.icon });
    },
  },
  {
    type: "cost-by-provider",
    tools: ["pi", "opencode"],
    baseOptions: ["raw", "hideWhenEmpty", "icon", "text"],
    baseOptionDefaults: { hideWhenEmpty: true },
    properties: [
      { id: "groupBy", kind: "choice", default: "provider", choices: Object.keys(GROUP_KEYS) },
      { id: "maxItems", kind: "number", default: 3, min: 1, max: 10 },
      { id: "costFormatStyle", kind: "choice", default: "default", choices: ["default", "compact"] },
    ],
    icon: "\u{f140b}",
    defaultStyle: style("green"),
    render: (d, o, put) => {
      if (!d.costBreakdown) return undefined;
      const groups = costGroups(d.costBreakdown, o.groupBy, o.maxItems);
      const compact = o.costFormatStyle === "compact";
      return put(groups.map((g) => `${g.name} ${money(g.cost, compact)}`).join(" · "));
    },
  },
];

// Remove the first `count` visible characters. ANSI codes stay.
function trimStart(text, count) {
  if (!count) return text;
  let out = "";
  let removed = 0;
  let i = 0;
  while (i < text.length) {
    const ansi = /^\x1b\[[0-?]*[ -/]*[@-~]/.exec(text.slice(i));
    if (ansi) {
      out += ansi[0];
      i += ansi[0].length;
      continue;
    }
    const ch = String.fromCodePoint(text.codePointAt(i));
    if (removed < count) removed += 1;
    else out += ch;
    i += ch.length;
  }
  return out;
}
