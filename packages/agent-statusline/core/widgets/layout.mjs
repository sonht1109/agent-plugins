// Layout widgets. Ported from pi-footer src/widgets/layout.
import { WIDGET_SEPARATORS, widgetSeparatorText } from "../separators.mjs";

const PLAIN = { fg: "default", bg: "default", bold: false };

export const layoutWidgets = [
  {
    type: "custom-text",
    baseOptions: ["text"],
    baseOptionDefaults: { text: "custom" },
    properties: [],
    defaultStyle: PLAIN,
    render: (d, o, put) => put(o.text),
  },
  {
    type: "flex-separator",
    baseOptions: [],
    properties: [{ id: "hideWhenEmpty", kind: "boolean", default: true }],
    defaultStyle: PLAIN,
    render: (d, o, put) => put(""),
  },
  {
    type: "separator",
    baseOptions: [],
    properties: [
      { id: "hideWhenEmpty", kind: "boolean", default: true },
      { id: "separator", kind: "choice", default: "pipe", choices: WIDGET_SEPARATORS },
      { id: "text", kind: "text", default: "|" },
    ],
    defaultStyle: PLAIN,
    render: (d, o, put) => put(widgetSeparatorText(o.separator, o.text)),
  },
  {
    type: "spacer",
    baseOptions: [],
    properties: [{ id: "width", kind: "number", default: 2, min: 1, max: 40 }],
    defaultStyle: PLAIN,
    render: (d, o, put) => put(" ".repeat(o.width)),
  },
];
