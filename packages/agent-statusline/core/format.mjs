// Number, time, and path formats. Ported from pi-footer src/widgets/utils.
import { sep } from "node:path";

function trimFixed(value, digits) {
  return value.toFixed(digits).replace(/\.0$/, "");
}

export function formatCount(value) {
  if (value < 1000) return `${value}`;
  if (value < 1000000) return `${trimFixed(value / 1000, 1)}k`;
  return `${trimFixed(value / 1000000, 1)}m`;
}

function formatCompactCount(value) {
  if (value < 1000) return `${value}`;
  if (value < 10000) return `${(value / 1000).toFixed(1)}k`;
  if (value < 1000000) return `${Math.round(value / 1000)}k`;
  if (value < 10000000) return `${(value / 1000000).toFixed(1)}M`;
  return `${Math.round(value / 1000000)}M`;
}

export function formatTokenCount(value, style) {
  return style === "compact" ? formatCompactCount(value) : formatCount(value);
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "0m";
  const totalMinutes = Math.max(1, Math.floor(ms / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

export function formatTime(timestamp) {
  if (timestamp === undefined) return "";
  return new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** Short form of a time span, for example "2h10m" or "45m". */
export function formatShortSpan(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "0m";
  const totalMinutes = Math.max(1, Math.round(ms / 60_000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return hours ? `${days}d${hours}h` : `${days}d`;
  if (hours > 0) return minutes ? `${hours}h${minutes}m` : `${hours}h`;
  return `${minutes}m`;
}

export function formatPercent(value, digits = 1) {
  return `${value.toFixed(digits).replace(/\.0$/, "")}%`;
}

function isInsideHome(path, home) {
  if (path === home) return true;
  const next = path[home.length];
  return path.startsWith(home) && (next === "/" || next === "\\");
}

function homePath(path, home) {
  if (!home || !isInsideHome(path, home)) return path;
  return `~${path.slice(home.length)}`;
}

function shortenPath(path, maxSegments, home) {
  const normalized = homePath(path, home);
  const parts = normalized.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= maxSegments) return normalized || sep;
  const prefix = normalized.startsWith("~") ? "~/…" : "…";
  return `${prefix}/${parts.slice(-maxSegments).join("/")}`;
}

function fishPath(path, segmentLength, home) {
  const normalized = homePath(path, home);
  const hasHome = normalized.startsWith("~");
  const parts = normalized.split(/[\\/]+/).filter(Boolean);
  const pathParts = hasHome ? parts.slice(1) : parts;
  if (pathParts.length <= 1) return normalized || sep;
  const prefix = hasHome ? "~/" : normalized.startsWith(sep) ? sep : "";
  const short = pathParts.map((part, index) =>
    index === pathParts.length - 1 ? part : Array.from(part).slice(0, segmentLength).join("") || part,
  );
  return `${prefix}${short.join("/")}`;
}

export function formatCwd(path, style, segments, home = process.env.HOME) {
  if (style === "full-home") return homePath(path, home);
  if (style === "fish") return fishPath(path, segments, home);
  return shortenPath(path, segments, home);
}
