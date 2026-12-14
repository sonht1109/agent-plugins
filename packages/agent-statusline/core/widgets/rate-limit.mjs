// Unified rate-limit widget that works across any tool adapter providing `data.rateLimits`.
import { formatCount, formatPercent, formatShortSpan } from "../format.mjs";
import { copilotRateLimits } from "../rate-limits.mjs";
import { conditionalColors, contextColorProperties } from "./spec.mjs";

const TEXT_OPTIONS = ["raw", "hideWhenEmpty", "icon", "text"];
const HIDE_EMPTY = { hideWhenEmpty: true, text: "" };

function formatWindow(w, o, now) {
  if (w.unlimited) return "unlimited";
  const reset = o.showReset && typeof w.resetsAt === "number" ? ` (${formatShortSpan(w.resetsAt - now)})` : "";
  const hasCount = typeof w.entitlement === "number" && w.entitlement > 0;

  if (typeof w.usedPercent !== "number") {
    if (typeof w.remainingAmount === "number") {
      const prefix = w.label ? `${w.label} ` : "";
      return `${prefix}${formatCount(w.remainingAmount)} left${reset}`;
    }
    return "";
  }

  if (hasCount) {
    if (o.style === "compact") return `${w.label} ${formatPercent(w.usedPercent)}${reset}`;
    if (o.style === "remaining") {
      if (w.remaining !== undefined) return `${formatCount(w.remaining)}/${formatCount(w.entitlement)} left${reset}`;
      return `${formatPercent(w.remainingPercent ?? 100 - w.usedPercent)} left${reset}`;
    }
    if (w.used !== undefined) {
      if (w.overage > 0) {
        return `${formatCount(w.used)}/${formatCount(w.entitlement)} +${formatCount(w.overage)}${reset}`;
      }
      return `${formatCount(w.used)}/${formatCount(w.entitlement)} ${formatPercent(w.usedPercent)}${reset}`;
    }
    return `${w.label} ${formatPercent(w.usedPercent)}${reset}`;
  }

  const prefix = w.label ? `${w.label} ` : "";
  if (o.style === "remaining") {
    const remaining = w.remainingPercent ?? Math.max(0, 100 - w.usedPercent);
    return `${prefix}${Math.round(remaining)}% left${reset}`;
  }
  return `${prefix}${Math.round(w.usedPercent)}%${reset}`;
}

function rateLimitWindows(d) {
  if (Array.isArray(d.rateLimits) && d.rateLimits.length) return d.rateLimits;
  if (d.copilotQuota) return copilotRateLimits(d.copilotQuota) ?? [];
  return [];
}

export const rateLimitWidgets = [
  {
    type: "rate-limit",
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
      const windows = rateLimitWindows(d);
      if (!windows.length) return put("");
      const parts = [];
      let maxUsed;
      for (const w of windows) {
        const text = formatWindow(w, o, d.now);
        if (!text) continue;
        parts.push(text);
        if (typeof w.usedPercent === "number") {
          maxUsed = maxUsed === undefined ? w.usedPercent : Math.max(maxUsed, w.usedPercent);
        }
      }
      if (!parts.length) return put("");
      return put(parts.join(" · "), conditionalColors(o, maxUsed));
    },
  },
];
