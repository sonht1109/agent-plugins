import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { basename } from "node:path";
import { text } from "../core/events.mjs";

function tail(file, maxBytes) {
  let fd;
  try {
    fd = openSync(file, "r");
    const stat = fstatSync(fd);
    if (!stat.isFile()) return "";
    const buf = Buffer.alloc(Math.min(stat.size, maxBytes));
    const length = readSync(fd, buf, 0, buf.length, stat.size - buf.length);
    return buf.toString("utf8", 0, length).trimEnd();
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// PermissionRequest precedes the reviewer decision. The turn's effective
// reviewer can differ from the user's config.toml (profiles and CLI overrides).
export function codexNeedsUser(data) {
  if (data.permission_mode && !["default", "acceptEdits", "plan"].includes(data.permission_mode)) return false;
  if (!text(data.turn_id) || !text(data.transcript_path)) return false;
  try {
    const lines = tail(data.transcript_path, 4 * 1024 * 1024).split("\n");
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('"turn_context"')) continue;
      const row = JSON.parse(lines[i]);
      if (row.type !== "turn_context") continue;
      const turn = row.payload;
      return turn?.turn_id === data.turn_id && turn.approvals_reviewer === "user" &&
        turn.approval_policy !== "never";
    }
  } catch {
    // A missing or unreadable transcript cannot confirm a user prompt.
  }
  return false;
}

// Copilot and agy omit the answer from their Stop payloads. Never search
// past a turn boundary for an older answer.
export function lastReply(file, filename, select) {
  if (!text(file) || basename(file) !== filename) return "";
  try {
    for (const line of tail(file, 256 * 1024).split("\n").reverse()) {
      if (!line) continue;
      const reply = select(JSON.parse(line));
      if (reply !== undefined) return text(reply);
    }
  } catch {
    // Missing, truncated or unreadable transcript. Still report completion.
  }
  return "";
}
