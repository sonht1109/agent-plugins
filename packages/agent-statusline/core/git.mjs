// Git data for the git widgets, with a short cache in a file.
// Claude Code starts a new process for each update, so the cache cannot stay in memory.
import * as fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const GIT_COMMANDS = {
  status: ["status", "--porcelain=v2", "--branch"],
  diff: ["diff", "--shortstat", "HEAD"],
  root: ["rev-parse", "--show-toplevel"],
  remote: ["remote", "get-url", "origin"],
};

export const CACHE_TTL_MS = 2000;
export const GIT_TIMEOUT_MS = 400;
export const REFRESH_TIMEOUT_MS = 10_000;
const CACHE_VERSION = 1;
const TEMP_MAX_AGE_MS = 60_000;
const LOCK_MAX_AGE_MS = 15_000;

export const EMPTY_GIT = Object.freeze({
  branch: null,
  sha: null,
  root: null,
  staged: 0,
  unstaged: 0,
  untracked: 0,
  insertions: 0,
  deletions: 0,
  ahead: 0,
  behind: 0,
  remote: null,
  isRepo: false,
});

export function parseStatus(text) {
  const info = { branch: null, sha: null, ahead: 0, behind: 0, staged: 0, unstaged: 0, untracked: 0 };
  for (const line of text.split("\n")) {
    if (line.startsWith("# branch.oid ")) {
      const oid = line.slice("# branch.oid ".length).trim();
      info.sha = /^[0-9a-f]{7,}$/.test(oid) ? oid.slice(0, 7) : null;
    } else if (line.startsWith("# branch.head ")) {
      const head = line.slice("# branch.head ".length).trim();
      info.branch = head === "(detached)" ? "HEAD" : head;
    } else if (line.startsWith("# branch.ab ")) {
      const match = /\+(\d+) -(\d+)/.exec(line);
      if (match) {
        info.ahead = Number(match[1]);
        info.behind = Number(match[2]);
      }
    } else if (line.startsWith("1 ") || line.startsWith("2 ") || line.startsWith("u ")) {
      const x = line[2];
      const y = line[3];
      if (x !== ".") info.staged += 1;
      if (y !== ".") info.unstaged += 1;
    } else if (line.startsWith("? ")) {
      info.untracked += 1;
    }
  }
  return info;
}

export function parseShortstat(text) {
  const insertions = /([0-9]+) insertion/.exec(text)?.[1];
  const deletions = /([0-9]+) deletion/.exec(text)?.[1];
  return { insertions: insertions ? Number(insertions) : 0, deletions: deletions ? Number(deletions) : 0 };
}

/** Remove a user name or token from a remote URL, for example https://user:token@host/repo. */
export function stripCredentials(url) {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]+@/i, "$1");
}

/** Run one git command. Never rejects. */
export async function runGit(args, cwd, timeoutMs = GIT_TIMEOUT_MS) {
  // Load child_process only when git must run. A fresh cache does not need it.
  const { execFile } = await import("node:child_process");
  return new Promise((resolve) => {
    execFile(
      "git",
      args,
      {
        cwd,
        timeout: timeoutMs,
        windowsHide: true,
        // GIT_OPTIONAL_LOCKS=0: `git status` does not take index.lock while the agent runs git.
        env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" },
      },
      (err, stdout) => {
        if (!err) return resolve({ ok: true, stdout });
        resolve({ ok: false, stdout: "", timedOut: Boolean(err.killed) });
      },
    );
  });
}

// Two 32-bit FNV-1a style hashes. node:crypto is not used, because it is slow to load.
// A collision only gives a cache miss, because the entry also stores the cwd.
export function hashPath(text) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

function cacheFile(dir, cwd) {
  return path.join(dir, `git-${hashPath(cwd)}.json`);
}

export function lockFile(dir, cwd) {
  return `${cacheFile(dir, cwd)}.lock`;
}

/**
 * Start a detached process that runs git with a long timeout and writes the cache.
 * The next statusline run then gets fresh data. A lock file stops a second refresh.
 * Returns true when a refresh started.
 */
export async function refreshInBackground(dir, cwd, needed, now = Date.now()) {
  const lock = lockFile(dir, cwd);
  try {
    if (now - fs.statSync(lock).mtimeMs < LOCK_MAX_AGE_MS) return false;
  } catch {
    // No lock.
  }
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(lock, String(process.pid));
    const { spawn } = await import("node:child_process");
    const script = fileURLToPath(new URL("./git-refresh.mjs", import.meta.url));
    const child = spawn(process.execPath, [script, dir, cwd, ...needed], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.on("error", () => fs.rmSync(lock, { force: true }));
    child.unref();
    return true;
  } catch {
    fs.rmSync(lock, { force: true });
    return false;
  }
}

function readCache(file, cwd) {
  try {
    const entry = JSON.parse(fs.readFileSync(file, "utf8"));
    if (entry?.v !== CACHE_VERSION || entry.cwd !== cwd || !Array.isArray(entry.has)) return null;
    return entry;
  } catch {
    return null;
  }
}

function removeOldTempFiles(dir, now) {
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".tmp")) continue;
    const file = path.join(dir, name);
    try {
      if (now - fs.statSync(file).mtimeMs > TEMP_MAX_AGE_MS) fs.unlinkSync(file);
    } catch {
      // Another process removed it.
    }
  }
}

// The rename makes the write atomic, so a killed process cannot leave a broken cache file.
function writeCache(dir, file, entry) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    removeOldTempFiles(dir, entry.at);
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(entry));
    fs.renameSync(temp, file);
  } catch {
    // No cache. The next run calls git again.
  }
}

const covers = (entry, needed) => needed.every((cmd) => entry.has.includes(cmd));

/**
 * Git data for `cwd`. `needed` lists keys of GIT_COMMANDS.
 * When git is too slow, it calls `onTimeout` and returns the old cached value,
 * or `{ hidden: true }` when there is none.
 */
export async function getGitInfo(cwd, needed, options = {}) {
  const {
    cacheDir,
    now = Date.now(),
    ttlMs = CACHE_TTL_MS,
    timeoutMs = GIT_TIMEOUT_MS,
    run = runGit,
    onTimeout,
  } = options;
  if (needed.length === 0) return { ...EMPTY_GIT };

  const file = cacheDir ? cacheFile(cacheDir, cwd) : null;
  const cached = file ? readCache(file, cwd) : null;
  if (cached && covers(cached, needed) && now - cached.at < ttlMs) return cached.info;

  const results = await Promise.all(needed.map((cmd) => run(GIT_COMMANDS[cmd], cwd, timeoutMs)));
  if (results.some((r) => r.timedOut)) {
    await onTimeout?.();
    return cached && covers(cached, needed) ? cached.info : { ...EMPTY_GIT, hidden: true };
  }

  const info = { ...EMPTY_GIT, isRepo: results.some((r) => r.ok) };
  needed.forEach((cmd, i) => {
    const { ok, stdout } = results[i];
    if (!ok) return;
    if (cmd === "status") Object.assign(info, parseStatus(stdout));
    if (cmd === "diff") Object.assign(info, parseShortstat(stdout));
    if (cmd === "root") info.root = path.basename(stdout.trim()) || null;
    if (cmd === "remote") info.remote = stripCredentials(stdout.trim()) || null;
  });
  if (file) writeCache(cacheDir, file, { v: CACHE_VERSION, at: now, cwd, has: needed, info });
  return info;
}
