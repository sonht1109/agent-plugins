// Monthly GitHub Copilot quota for the copilot-quota widget, cached in a file.
// Copilot CLI starts a new process for each update, so renders read the cache and
// never wait for the network. When the cache is missing or old, a detached process refreshes it.
import * as fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const CACHE_TTL_MS = 120_000;
export const ERROR_TTL_MS = 300_000;
export const STALE_MAX_AGE_MS = 3_600_000;
export const FETCH_TIMEOUT_MS = 10_000;
const CACHE_VERSION = 1;
const TEMP_MAX_AGE_MS = 60_000;
const LOCK_MAX_AGE_MS = 20_000;
const API_URL = "https://api.github.com/copilot_internal/user";

const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const positive = (value) => (num(value) > 0 ? value : undefined);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function parseResetMs(body, snap) {
  const snapReset = positive(snap.quota_reset_at);
  if (snapReset !== undefined) return snapReset * 1000;
  const text = body.quota_reset_date_utc ?? body.quota_reset_date;
  if (typeof text !== "string" || !text) return undefined;
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * Parse a GitHub `/copilot_internal/user` response into the quota shape that widgets read.
 * Returns null when the response has no usable quota snapshot.
 */
export function parseCopilotQuota(body) {
  if (typeof body !== "object" || body === null) return null;
  const snapshots = body.quota_snapshots;
  const snap = snapshots?.premium_interactions ?? snapshots?.chat;
  if (typeof snap !== "object" || snap === null) return null;
  if (snap.unlimited === true) return { unlimited: true };

  const entitlement = positive(snap.entitlement);
  const remaining =
    num(snap.remaining) !== undefined
      ? Math.max(0, Math.round(snap.remaining))
      : num(snap.quota_remaining) !== undefined
        ? Math.max(0, Math.round(snap.quota_remaining))
        : undefined;
  const overage = Math.max(0, Math.round(num(snap.overage_count) ?? 0));

  let percentRemaining;
  if (num(snap.percent_remaining) !== undefined) {
    percentRemaining = clamp(snap.percent_remaining, 0, 100);
  } else if (entitlement !== undefined && remaining !== undefined) {
    percentRemaining = clamp((remaining / entitlement) * 100, 0, 100);
  } else {
    return null;
  }

  const usedPercent = Math.round(clamp(100 - percentRemaining, 0, 100) * 10) / 10;
  const tokenBased = Boolean(snap.token_based_billing ?? body.token_based_billing);
  let used;
  if (tokenBased && num(snap.credits_used) !== undefined) {
    used = Math.max(0, Math.round(snap.credits_used));
  } else if (entitlement !== undefined && remaining !== undefined) {
    used = Math.max(0, Math.round(entitlement - remaining)) + overage;
  }

  return {
    unlimited: false,
    usedPercent,
    percentRemaining: Math.round(percentRemaining * 10) / 10,
    used,
    remaining,
    entitlement,
    overage,
    tokenBased,
    resetsAt: parseResetMs(body, snap),
  };
}

export function cacheFile(dir) {
  return path.join(dir, "copilot-quota.json");
}

export function lockFile(dir) {
  return `${cacheFile(dir)}.lock`;
}

function readCache(file) {
  try {
    const entry = JSON.parse(fs.readFileSync(file, "utf8"));
    if (entry?.v !== CACHE_VERSION || typeof entry.at !== "number") return null;
    return entry;
  } catch {
    return null;
  }
}

function removeOldTempFiles(dir, now) {
  for (const name of fs.readdirSync(dir)) {
    if (!name.startsWith("copilot-quota.json.") || !name.endsWith(".tmp")) continue;
    const file = path.join(dir, name);
    try {
      if (now - fs.statSync(file).mtimeMs > TEMP_MAX_AGE_MS) fs.unlinkSync(file);
    } catch {
      // Another process removed it.
    }
  }
}

function writeCache(dir, file, entry) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    removeOldTempFiles(dir, entry.at);
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(entry));
    fs.renameSync(temp, file);
  } catch {
    // Ignore cache write errors; the next run will try again.
  }
}

async function runGhApi(env, timeoutMs) {
  const { execFile } = await import("node:child_process");
  return new Promise((resolve) => {
    execFile(
      "gh",
      ["api", "/copilot_internal/user"],
      { timeout: timeoutMs, windowsHide: true, env },
      (err, stdout) => {
        if (!err) return resolve({ ok: true, stdout });
        resolve({ ok: false, notFound: err.code === "ENOENT" });
      },
    );
  });
}

async function fetchWithToken(token, timeoutMs, fetchFn) {
  const res = await fetchFn(API_URL, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "User-Agent": "GitHubCopilotChat/0.35.0",
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return { ok: false, quota: null };
  return { ok: true, quota: parseCopilotQuota(await res.json()) };
}

/**
 * Fetch the Copilot quota from GitHub. Never throws.
 * Uses `gh api /copilot_internal/user`, or falls back to `GH_TOKEN`/`GITHUB_TOKEN` with `fetch`
 * when `gh` is not installed.
 */
export async function fetchCopilotQuota({
  env = process.env,
  timeoutMs = FETCH_TIMEOUT_MS,
  execGh = runGhApi,
  fetchFn = globalThis.fetch,
} = {}) {
  try {
    const gh = await execGh(env, timeoutMs);
    if (gh.ok) return { ok: true, quota: parseCopilotQuota(JSON.parse(gh.stdout)) };
    const token = env.GH_TOKEN || env.GITHUB_TOKEN;
    if (gh.notFound && token && typeof fetchFn === "function") {
      return await fetchWithToken(token, timeoutMs, fetchFn);
    }
    return { ok: false, quota: null };
  } catch {
    return { ok: false, quota: null };
  }
}

function usableQuota(entry, now, staleMaxAgeMs) {
  if (!entry?.quota) return null;
  if (typeof entry.quotaAt === "number" && now - entry.quotaAt > staleMaxAgeMs) return null;
  return entry.quota;
}

/** Fetch fresh quota and update the cache file. Keeps the last good quota on a transient error. */
export async function refreshCopilotQuota({
  cacheDir,
  now = Date.now(),
  env = process.env,
  staleMaxAgeMs = STALE_MAX_AGE_MS,
  fetchQuota = fetchCopilotQuota,
} = {}) {
  const file = cacheFile(cacheDir);
  const previous = readCache(file);
  const result = await fetchQuota({ env });
  const entry = result.ok
    ? { v: CACHE_VERSION, at: now, ok: true, quotaAt: result.quota ? now : null, quota: result.quota }
    : {
        v: CACHE_VERSION,
        at: now,
        ok: false,
        quotaAt: usableQuota(previous, now, staleMaxAgeMs) ? previous.quotaAt : null,
        quota: usableQuota(previous, now, staleMaxAgeMs),
      };
  writeCache(cacheDir, file, entry);
  return entry.quota;
}

/**
 * Start a detached process that fetches the Copilot quota and writes the cache.
 * A lock file stops parallel refreshes. Returns true when a refresh started.
 */
export async function refreshCopilotQuotaInBackground(dir, now = Date.now(), env = process.env) {
  const lock = lockFile(dir);
  try {
    if (now - fs.statSync(lock).mtimeMs < LOCK_MAX_AGE_MS) return false;
  } catch {
    // No lock.
  }
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(lock, String(process.pid));
    const { spawn } = await import("node:child_process");
    const script = fileURLToPath(new URL("./copilot-quota-refresh.mjs", import.meta.url));
    const child = spawn(process.execPath, [script, dir], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env,
    });
    child.on("error", () => fs.rmSync(lock, { force: true }));
    child.unref();
    return true;
  } catch {
    fs.rmSync(lock, { force: true });
    return false;
  }
}

/**
 * Cached Copilot quota. Never waits for the network.
 * When the cache is missing or old, starts a detached background refresh and returns the last value (or null).
 */
export async function getCopilotQuota({
  cacheDir,
  now = Date.now(),
  env = process.env,
  ttlMs = CACHE_TTL_MS,
  errorTtlMs = ERROR_TTL_MS,
  staleMaxAgeMs = STALE_MAX_AGE_MS,
  triggerRefresh = refreshCopilotQuotaInBackground,
} = {}) {
  if (!cacheDir) return null;
  const cached = readCache(cacheFile(cacheDir));
  const fresh = cached && (cached.ok ? now - cached.at < ttlMs : now - cached.at < errorTtlMs);
  if (fresh) return usableQuota(cached, now, staleMaxAgeMs);
  try {
    await triggerRefresh(cacheDir, now, env);
  } catch {
    // Ignore refresh start errors so a render never fails.
  }
  return usableQuota(cached, now, staleMaxAgeMs);
}
