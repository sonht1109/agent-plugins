// Model, context window, working dir, and session widgets.
// Ported from pi-footer src/widgets/core and src/widgets/session.
import { basename } from "node:path";
import { formatCwd, formatDuration, formatTime, formatTokenCount } from "../format.mjs";
import { conditionalColors, contextColorProperties, noDataWidget, tokenFormatProperty } from "./spec.mjs";

const ROBOT = "\u{f06a9}";
const HOURGLASS = "\u{f13ab}";

export const coreWidgets = [
  {
    type: "model",
    baseOptions: ["raw", "icon"],
    properties: [{ id: "showProvider", kind: "boolean", default: false }],
    icon: ROBOT,
    defaultStyle: { fg: "cyan", bg: "default", bold: false },
    render: (d, o, put) =>
      put(o.showProvider && d.provider ? `${d.provider}/${d.model ?? "no-model"}` : (d.model ?? "no-model")),
  },
  {
    type: "provider",
    baseOptions: ["raw", "hideWhenEmpty", "icon", "text"],
    properties: [],
    icon: "\u{f048b}",
    defaultStyle: { fg: "cyan", bg: "default", bold: false },
    render: (d, o, put) => put(d.provider),
  },
  {
    type: "model-provider",
    baseOptions: ["raw", "icon"],
    properties: [],
    icon: ROBOT,
    defaultStyle: { fg: "cyan", bg: "default", bold: false },
    render: (d, o, put) => put(d.provider ? `${d.provider}/${d.model ?? "no-model"}` : (d.model ?? "no-model")),
  },
  {
    type: "thinking-level",
    baseOptions: ["raw", "hideWhenEmpty", "icon", "text"],
    baseOptionDefaults: { text: "" },
    properties: [],
    icon: "\u{f0208}",
    defaultStyle: { fg: "magenta", bg: "default", bold: false },
    render: (d, o, put) => put(d.thinkingLevel),
  },
  {
    type: "context-window",
    baseOptions: ["raw", "hideWhenZero", "icon"],
    properties: [tokenFormatProperty, ...contextColorProperties],
    icon: "\u{f035b}",
    defaultStyle: { fg: "brightBlack", bg: "default", bold: false },
    render: (d, o, put) =>
      put(
        d.contextMaxTokens ? formatTokenCount(d.contextMaxTokens, o.tokenFormatStyle) : "?",
        conditionalColors(o, d.contextPercent),
      ),
  },
  {
    type: "cwd",
    baseOptions: ["raw", "icon"],
    properties: [
      { id: "cwdDisplayStyle", kind: "choice", default: "default", choices: ["default", "full-home", "fish"] },
      { id: "segments", kind: "number", default: 2, min: 1, max: 8 },
    ],
    icon: "\u{f07c}",
    defaultStyle: { fg: "blue", bg: "default", bold: false },
    render: (d, o, put) => put(formatCwd(d.cwd, o.cwdDisplayStyle, o.segments) || basename(d.cwd)),
  },
  {
    type: "cwd-basename",
    baseOptions: ["raw", "hideWhenEmpty", "icon", "text"],
    baseOptionDefaults: { text: "" },
    properties: [],
    icon: "\u{f07b}",
    defaultStyle: { fg: "blue", bg: "default", bold: false },
    render: (d, o, put) => put(basename(d.cwd)),
  },
  {
    type: "session-name",
    baseOptions: ["raw", "hideWhenEmpty", "icon", "text"],
    baseOptionDefaults: { hideWhenEmpty: true },
    properties: [],
    icon: "\u{f0379}",
    defaultStyle: { fg: "cyan", bg: "default", bold: false },
    render: (d, o, put) => put(d.sessionName),
  },
  {
    type: "session-id",
    baseOptions: ["raw", "hideWhenEmpty", "icon", "text"],
    baseOptionDefaults: { text: "" },
    properties: [],
    icon: "\u{f0219}",
    defaultStyle: { fg: "cyan", bg: "default", bold: false },
    render: (d, o, put) => put(d.sessionId),
  },
  {
    type: "total-time",
    baseOptions: ["raw", "icon"],
    properties: [],
    icon: HOURGLASS,
    defaultStyle: { fg: "yellow", bg: "default", bold: false },
    render: (d, o, put) => put(formatDuration(d.durationMs)),
  },
  {
    type: "elapsed",
    baseOptions: ["raw", "icon"],
    properties: [],
    icon: HOURGLASS,
    defaultStyle: { fg: "yellow", bg: "default", bold: false },
    render: (d, o, put) => put(formatDuration(d.durationMs)),
  },
  {
    type: "session-start",
    baseOptions: ["raw", "hideWhenEmpty", "icon", "text"],
    baseOptionDefaults: { text: "" },
    properties: [],
    icon: "\u{f1442}",
    defaultStyle: { fg: "yellow", bg: "default", bold: false },
    render: (d, o, put) => put(d.durationMs === undefined ? "" : formatTime(d.now - d.durationMs)),
  },
  {
    type: "last-activity",
    baseOptions: ["raw", "hideWhenEmpty", "icon", "text"],
    baseOptionDefaults: { text: "" },
    properties: [],
    icon: "\u{f1443}",
    defaultStyle: { fg: "yellow", bg: "default", bold: false },
    render: (d, o, put) => put(formatTime(d.now)),
  },
];

// pi-footer types that have no data in Claude Code, or that are not planned.
export const NO_DATA_TYPES = [
  "text-verbosity",
  "active-tools",
  "event",
  "external-status",
  "messages",
  "user-messages",
  "assistant-messages",
  "total-messages",
  "tool-results",
  "compactions",
  "input-speed",
  "output-speed",
  "total-speed",
  "runtime",
];

export const noDataWidgets = NO_DATA_TYPES.map(noDataWidget);
