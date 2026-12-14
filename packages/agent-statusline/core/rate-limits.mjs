// Normalize rate-limit and quota payloads from each tool into one list of windows.
// Any future adapter can populate `data.rateLimits` with this same window shape:
//   { id, label, usedPercent?, remainingPercent?, resetsAt?, used?, remaining?,
//     entitlement?, overage?, remainingAmount?, unlimited? }

const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function parseTimeMs(value) {
  if (typeof value !== "string" || !value) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Normalize Claude Code's `rate_limits` object (`five_hour`, `seven_day`). */
export function claudeRateLimits(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const windows = [];
  for (const [key, id, label] of [
    ["five_hour", "5h", "5h"],
    ["seven_day", "7d", "7d"],
  ]) {
    const entry = raw[key];
    const used = num(entry?.used_percentage);
    if (used === undefined) continue;
    const usedPercent = clamp(used, 0, 100);
    const resetsAt = num(entry.resets_at) !== undefined ? entry.resets_at * 1000 : undefined;
    windows.push({
      id,
      label,
      usedPercent,
      remainingPercent: clamp(100 - usedPercent, 0, 100),
      resetsAt,
    });
  }
  return windows.length ? windows : undefined;
}

function agyModelGroup(model) {
  const name = `${model?.id ?? ""} ${model?.display_name ?? ""}`.toLowerCase();
  if (!name.trim()) return undefined;
  if (name.includes("gemini") || name.includes("orchestrator")) return "gemini";
  if (
    name.includes("claude") ||
    name.includes("sonnet") ||
    name.includes("opus") ||
    name.includes("haiku") ||
    name.includes("gpt") ||
    name.includes("codex") ||
    name.includes("openai") ||
    name.includes("anthropic") ||
    /\bo[134]\b/.test(name)
  ) {
    return "3p";
  }
  return undefined;
}

function agyBucketGroup(id) {
  const lower = id.toLowerCase();
  if (lower.startsWith("gemini-")) return "gemini";
  if (lower.startsWith("3p-")) return "3p";
  return undefined;
}

function agyWindowMeta(bucketId) {
  const lower = bucketId.toLowerCase();
  if (lower === "5h" || lower.endsWith("-5h") || lower.includes("five_hour")) {
    return { id: "5h", label: "5h", order: 1 };
  }
  if (lower === "1d" || lower === "24h" || lower === "daily" || lower.endsWith("-daily") || lower.endsWith("-1d")) {
    return { id: "1d", label: "1d", order: 2 };
  }
  if (lower === "7d" || lower === "weekly" || lower.endsWith("-weekly") || lower.endsWith("-7d")) {
    return { id: "7d", label: "7d", order: 3 };
  }
  if (lower === "30d" || lower === "monthly" || lower.endsWith("-monthly") || lower.endsWith("-30d")) {
    return { id: "30d", label: "30d", order: 4 };
  }
  return { id: bucketId, label: bucketId, order: 5 };
}

/** Normalize agy's `quota` map of bucket IDs into rate-limit windows. */
export function agyRateLimits(quota, model, now = Date.now()) {
  if (!quota || typeof quota !== "object" || Array.isArray(quota)) return undefined;
  const active = Object.entries(quota).filter(
    ([, entry]) =>
      entry &&
      typeof entry === "object" &&
      entry.disabled !== true &&
      (num(entry.remaining_fraction) !== undefined || num(entry.remaining_amount) !== undefined),
  );
  if (!active.length) return undefined;

  const group = agyModelGroup(model);
  const matching = group ? active.filter(([id]) => agyBucketGroup(id) === group) : [];
  const chosen = matching.length ? matching : active;

  const mapped = chosen.map(([bucketId, entry]) => {
    const meta = agyWindowMeta(bucketId);
    const frac = num(entry.remaining_fraction);
    const amount = num(entry.remaining_amount);
    const resetInSec = num(entry.reset_in_seconds);
    const resetsAt =
      parseTimeMs(entry.reset_time) ??
      (resetInSec !== undefined && resetInSec > 0 ? now + resetInSec * 1000 : undefined);

    if (frac !== undefined) {
      const remainingPercent = clamp(frac * 100, 0, 100);
      return {
        bucketId,
        order: meta.order,
        window: {
          id: meta.id,
          label: meta.label,
          usedPercent: clamp(100 - remainingPercent, 0, 100),
          remainingPercent,
          resetsAt,
        },
      };
    }
    return {
      bucketId,
      order: meta.order,
      window: {
        id: meta.id,
        label: meta.label,
        remainingAmount: Math.max(0, Math.round(amount)),
        resetsAt,
      },
    };
  });

  // If multiple buckets collapse to the same short label, keep their full bucket IDs so each stays distinct.
  const labelCounts = new Map();
  for (const item of mapped) labelCounts.set(item.window.label, (labelCounts.get(item.window.label) ?? 0) + 1);
  for (const item of mapped) {
    if (labelCounts.get(item.window.label) > 1) {
      item.window.id = item.bucketId;
      item.window.label = item.bucketId;
    }
  }

  mapped.sort((a, b) => a.order - b.order);
  return mapped.map((item) => item.window);
}

/** Normalize a parsed GitHub Copilot quota snapshot into rate-limit windows. */
export function copilotRateLimits(q) {
  if (!q || typeof q !== "object") return undefined;
  if (q.unlimited === true) return [{ id: "quota", label: "quota", unlimited: true }];
  const usedPercent = num(q.usedPercent);
  if (usedPercent === undefined) return undefined;
  const remainingPercent = num(q.percentRemaining) ?? clamp(100 - usedPercent, 0, 100);
  return [
    {
      id: "quota",
      label: "quota",
      usedPercent,
      remainingPercent,
      used: num(q.used),
      remaining: num(q.remaining),
      entitlement: num(q.entitlement),
      overage: num(q.overage) ?? 0,
      resetsAt: num(q.resetsAt),
    },
  ];
}
