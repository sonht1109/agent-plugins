// Widgets for data that only GitHub Copilot CLI uses.
import { formatCount, formatPercent, formatShortSpan } from "../format.mjs";
import { conditionalColors, contextColorProperties } from "./spec.mjs";

const TEXT_OPTIONS = ["raw", "hideWhenEmpty", "icon", "text"];
const HIDE_EMPTY = { hideWhenEmpty: true, text: "" };

function quotaText(q, o, now) {
  if (q.unlimited) return "unlimited";
  if (typeof q.usedPercent !== "number") return "";
  const reset = o.showReset && typeof q.resetsAt === "number" ? ` (${formatShortSpan(q.resetsAt - now)})` : "";
  if (o.style === "compact") return `quota ${formatPercent(q.usedPercent)}${reset}`;
  if (o.style === "remaining") {
    if (q.remaining !== undefined && q.entitlement) {
      return `${formatCount(q.remaining)}/${formatCount(q.entitlement)} left${reset}`;
    }
    return `${formatPercent(q.percentRemaining)} left${reset}`;
  }
  if (q.used !== undefined && q.entitlement) {
    if (q.overage > 0) return `${formatCount(q.used)}/${formatCount(q.entitlement)} +${formatCount(q.overage)}${reset}`;
    return `${formatCount(q.used)}/${formatCount(q.entitlement)} ${formatPercent(q.usedPercent)}${reset}`;
  }
  return `quota ${formatPercent(q.usedPercent)}${reset}`;
}

export const copilotWidgets = [
  {
    type: "copilot-quota",
    legacy: true,
    tools: ["copilot"],
    copilotQuota: true,
    baseOptions: TEXT_OPTIONS,
    baseOptionDefaults: HIDE_EMPTY,
    properties: [
      { id: "style", kind: "choice", default: "default", choices: ["default", "compact", "remaining"] },
      { id: "showReset", kind: "boolean", default: true },
      ...contextColorProperties,
    ],
    icon: "\u{f0e4}",
    defaultStyle: { fg: "yellow", bg: "default", bold: false },
    render: (d, o, put) => {
      const q = d.copilotQuota;
      if (!q) return put("");
      return put(quotaText(q, o, d.now), conditionalColors(o, q.usedPercent));
    },
  },
];
