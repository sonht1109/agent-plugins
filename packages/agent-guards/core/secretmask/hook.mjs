// secretmask runtime for command hooks (Claude Code, Codex, Copilot, agy).
// Each hook call is a new process. Thus the session is kept in a file per agent
// session: <state dir>/<sha256(session id)>.json, with mode 0600. The file holds the
// real values, so isolate the state directory from untrusted tools.
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import path from "node:path";
import { stateDir } from "../paths.mjs";
import {
  buildPatternSet,
  findUnknownPlaceholders,
  loadConfig,
  PlaceholderSession,
  redactDeep,
  restoreDeep,
  unknownPlaceholderReason,
} from "./engine.mjs";
import { hasPlaceholderMarker } from "./prefix.mjs";

export { stateDir };
const LOCK_WAIT_MS = 3000;
const LOCK_STALE_MS = 15000;

function sessionFile(sessionKey) {
  const id = createHash("sha256")
    .update(String(sessionKey))
    .digest("hex")
    .slice(0, 32);
  return path.join(stateDir(), `${id}.json`);
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// A lock directory serializes read-modify-write across parallel hook processes.
// Returns false when the lock is not free in time.
function acquireLock(lock) {
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      return true;
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
    }
    try {
      if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) {
        fs.rmSync(lock, { recursive: true, force: true });
        continue;
      }
    } catch {
      continue;
    }
    if (Date.now() > deadline) return false;
    sleep(20);
  }
}

function readSession(file, options) {
  try {
    return PlaceholderSession.fromJSON(
      JSON.parse(fs.readFileSync(file, "utf8")),
      options,
    );
  } catch {
    return null;
  }
}

function writeSession(file, session) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(session.toJSON()), { mode: 0o600, flag: "wx" });
  fs.renameSync(tmp, file);
}

// Removes session files that nothing used for longer than the TTL.
function sweep(dir, ttlMs) {
  if (!(ttlMs > 0)) return;
  const now = Date.now();
  for (const name of fs.readdirSync(dir)) {
    if (!/^[0-9a-f]{32}\.json$/.test(name)) continue;
    const file = path.join(dir, name);
    try {
      if (now - fs.statSync(file).mtimeMs > ttlMs) fs.rmSync(file);
    } catch {
      // Another process removed it.
    }
  }
}

function sessionOptions(config) {
  return {
    prefix: config.prefix,
    ttlMs: config.ttlMs,
    maxMappings: config.maxMappings,
  };
}

export function loadSession(sessionKey, config) {
  const session = readSession(sessionFile(sessionKey), sessionOptions(config));
  session?.cleanup();
  // Re-read under the write lock before persisting expiry. Another hook
  // might have added a mapping since the initial read.
  if (session?.dirty) return updateSession(sessionKey, config, (current) => current);
  return session;
}

// Runs fn(session) under the lock and saves the session if fn changed it.
// A failure to save is soft: fn's result is still returned, and the error goes to warn.
export function updateSession(sessionKey, config, fn, warn = () => {}) {
  const dir = stateDir();
  const file = sessionFile(sessionKey);
  let locked = false;
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    locked = acquireLock(`${file}.lock`);
    if (!locked) warn("lock timeout, new placeholders may not be saved");
  } catch (err) {
    warn(`state dir error: ${err.message}`);
  }
  try {
    const existing = readSession(file, sessionOptions(config));
    const session = existing ?? new PlaceholderSession(sessionOptions(config));
    session.cleanup();
    const result = fn(session);
    if (session.dirty && locked) {
      try {
        if (!existing) sweep(dir, config.ttlMs);
        writeSession(file, session);
      } catch (err) {
        warn(`cannot save session: ${err.message}`);
      }
    }
    return result;
  } finally {
    if (locked) fs.rmSync(`${file}.lock`, { recursive: true, force: true });
  }
}

// Gets one key per agent session. Without a session id, the cwd is the key.
// agy subagents use the key of the root conversation, so that they can restore the
// placeholders that the parent gives them.
export function sessionKeyOf(raw) {
  const id =
    raw?.session_id ??
    raw?.sessionId ??
    raw?.rootConversationId ??
    raw?.conversationId;
  if (id) return `session:${id}`;
  return `cwd:${raw?.cwd || process.cwd()}`;
}

export function loadContext(raw) {
  const config = loadConfig(raw?.cwd);
  return { config, key: sessionKeyOf(raw) };
}

// Before a tool runs: put the real values back into the tool input.
// Returns null when the input has no placeholder.
// Returns { deny: reason } when a placeholder is not known. The tool must not run with a
// placeholder in place of a real value.
export function handlePreToolUse(raw, input) {
  const { config, key } = loadContext(raw);
  const json = JSON.stringify(input ?? null);
  if (!hasPlaceholderMarker(json)) return null;

  const session =
    loadSession(key, config) ?? new PlaceholderSession(sessionOptions(config));
  const restored = restoreDeep(input, session);
  const unknown = findUnknownPlaceholders(JSON.stringify(restored), session);
  if (unknown.length && config.blockUnknownPlaceholders) {
    return { deny: unknownPlaceholderReason(unknown) };
  }
  if (JSON.stringify(restored) === json) return null;
  return { input: restored };
}

// After a tool runs: replace secrets in the tool output with placeholders.
// Returns null when nothing changed.
export function handlePostToolUse(raw, output, warn) {
  if (output === undefined || output === null) return null;
  const { config, key } = loadContext(raw);
  const patterns = buildPatternSet(config.patterns, config.enabled);
  for (const e of patterns.errors) warn?.(`bad regex ignored: ${e}`);

  const before = JSON.stringify(output);
  return updateSession(
    key,
    config,
    (session) => {
      const redacted = redactDeep(output, patterns, session, sourceOf(raw));
      return JSON.stringify(redacted) === before ? null : { output: redacted };
    },
    warn,
  );
}

export async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

// Names the source of a tool output: the tool and its input. The same call gives the
// same placeholders again. If a client does not send them, the source is empty.
export function sourceOf(raw) {
  const tool = raw?.tool_name ?? raw?.toolName ?? raw?.toolCall?.name ?? "";
  try {
    return JSON.stringify([tool, toolInputOf(raw) ?? null]);
  } catch {
    return String(tool);
  }
}

// Reads the tool input from Claude Code (tool_input), VS Code (tool_input),
// Copilot CLI (toolArgs, a JSON string or an object) or agy (toolCall.args).
export function toolInputOf(raw) {
  if (raw?.tool_input !== undefined) return raw.tool_input;
  if (raw?.toolCall?.args !== undefined) return raw.toolCall.args;
  const args = raw?.toolArgs;
  if (typeof args === "string") {
    try {
      return JSON.parse(args);
    } catch {
      return args;
    }
  }
  return args;
}
