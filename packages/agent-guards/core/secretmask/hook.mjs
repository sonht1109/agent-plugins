// Each command hook runs in a separate process. Share only encrypted state.
import {
  encryptedName, ensureMasterKey, hasPreviousGeneration, legacyName, readState, saveState, sessionPaths,
} from "./storage.mjs";
import * as fs from "node:fs";
import path from "node:path";
import { masterKeyFile, stateDir } from "../paths.mjs";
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

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// A lock directory serializes read-modify-write across parallel hook processes.
// Returns false when the lock is not free in time.
function acquireLock(lock) {
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      fs.mkdirSync(lock, { mode: 0o700 });
      return true;
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
    }
    try {
      if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) {
        fs.rmdirSync(lock);
        continue;
      }
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
    }
    if (Date.now() > deadline) return false;
    sleep(20);
  }
}

// Delete only expired, package-owned files. Never sweep another active writer.
function sweep(dir, ttlMs, currentId) {
  if (!(ttlMs > 0)) return;
  const cutoff = Date.now() - ttlMs;
  for (const name of fs.readdirSync(dir)) {
    if (!legacyName.test(name) && !encryptedName.test(name)) continue;
    const file = path.join(dir, name);
    const id = name.slice(0, 32);
    try {
      if (id !== currentId && fs.existsSync(path.join(dir, id + ".json.lock"))) continue;
      const stat = fs.lstatSync(file);
      if (stat.isFile() && stat.mtimeMs < cutoff) fs.unlinkSync(file);
    } catch {
      // Best effort. A concurrent cleanup may already have removed it.
    }
  }
}

const logWarning = (msg) => process.stderr.write("secretmask: " + msg + "\n");

// Keep v1 and v2 writers on the same lock. Storage errors never expose raw
// tool output. Only post hooks may proceed with an ephemeral mapping table.
function withSession(sessionKey, config, fn, warn, reading) {
  const dir = stateDir();
  const options = { prefix: config.prefix, ttlMs: config.ttlMs, maxMappings: config.maxMappings };
  let master, paths, state, lock;
  try {
    try {
      master = ensureMasterKey();
      paths = sessionPaths(dir, sessionKey, master);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      if (!acquireLock(paths.legacy + ".lock")) throw new Error("Lock timeout");
      lock = paths.legacy + ".lock";
      state = readState(paths, master, options);
    } catch {
      warn("Cannot access encrypted session or master key. Check agent-guards doctor.");
      if (reading) throw new Error("SecretMask session unavailable");
      return fn(new PlaceholderSession(options), master?.body);
    }

    const { session, fresh, reset, migrate } = state;
    if (reset) warn("Master key changed. Starting a new session. Read sources again for fresh placeholders.");
    session.cleanup();
    const result = fn(session, master.body, fresh, paths);
    if (session.dirty || migrate || reset) {
      try {
        saveState(paths, master, session, migrate);
        if (fresh || migrate) sweep(dir, config.ttlMs, paths.id);
      } catch {
        warn("Cannot save encrypted session. New placeholders may be unavailable.");
        if (reading) throw new Error("SecretMask session unavailable");
      }
    }
    return result;
  } finally {
    if (lock) {
      try {
        fs.rmdirSync(lock);
      } catch {
        warn("Could not release session lock.");
      }
    }
  }
}

export function loadSession(sessionKey, config) {
  return withSession(sessionKey, config, (session, _, fresh) => fresh ? null : session, logWarning, true);
}

export function updateSession(sessionKey, config, fn, warn = logWarning) {
  return withSession(sessionKey, config, (session) => fn(session), warn, false);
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
export function handlePreToolUse(raw, input, warn = logWarning) {
  const json = JSON.stringify(input ?? null);
  const needsRestore = hasPlaceholderMarker(json);
  // Recover on the next tool call even when its arguments are plain text.
  // Normal calls only need a stat, never a session read or decryption.
  if (!needsRestore && fs.existsSync(masterKeyFile())) return null;

  try {
    const { config, key } = loadContext(raw);
    return withSession(key, config, (session, _, fresh, paths) => {
      if (!needsRestore) return null;
      const restored = restoreDeep(input, session);
      const after = JSON.stringify(restored);
      const unknown = findUnknownPlaceholders(after, session);
      if (unknown.length && (config.blockUnknownPlaceholders || hasPreviousGeneration(paths))) {
        return { deny: unknownPlaceholderReason(unknown) };
      }
      return after === json ? null : { input: restored };
    }, warn, true);
  } catch {
    if (!needsRestore) return null;
    return { deny: "secretmask: cannot restore placeholders. Check agent-guards doctor." };
  }
}

// After a tool runs: replace secrets in the tool output with placeholders.
// Returns null when nothing changed.
export function handlePostToolUse(raw, output, warn = logWarning) {
  if (output === undefined || output === null) return null;
  const { config, key } = loadContext(raw);
  const patterns = buildPatternSet(config.patterns, config.enabled);
  for (const e of patterns.errors) warn?.(`bad regex ignored: ${e}`);

  const before = JSON.stringify(output);
  return withSession(
    key,
    config,
    (session, masterBody) => {
      const redacted = redactDeep(output, patterns, session, sourceOf(raw), masterBody);
      return JSON.stringify(redacted) === before ? null : { output: redacted };
    },
    warn,
    false,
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
