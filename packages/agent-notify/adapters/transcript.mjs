import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { basename } from "node:path";
import { list, text } from "../core/events.mjs";

function tail(file, maxBytes) {
  let fd;
  try {
    fd = openSync(file, "r");
    const stat = fstatSync(fd);
    if (!stat.isFile()) return "";
    const buf = Buffer.alloc(Math.min(stat.size, maxBytes));
    const length = readSync(fd, buf, 0, buf.length, stat.size - buf.length);
    const chunk = buf.toString("utf8", 0, length).trimEnd();
    if (stat.size <= maxBytes) return chunk;
    const newline = chunk.indexOf("\n");
    return newline === -1 ? "" : chunk.slice(newline + 1);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function tailLines(file, filenames, maxBytes = 1024 * 1024) {
  const allowed = Array.isArray(filenames) ? filenames : [filenames];
  if (!text(file) || !allowed.includes(basename(file))) return [];
  return tail(file, maxBytes).split("\n").reverse();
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
export function agyReply(file) {
  try {
    for (const line of tailLines(file, ["transcript.jsonl", "transcript_full.jsonl"])) {
      if (!line) continue;
      const row = JSON.parse(line);
      if (row.type === "PLANNER_RESPONSE" && text(row.content)) return text(row.content);
      if (row.type === "USER_INPUT") return "";
    }
  } catch {
    // Missing, truncated or unreadable transcript. Still report completion.
  }
  return "";
}

// Copilot autopilot mode puts the final answer in session.task_complete.
// Keep both assistant text and the task summary when the same turn has both.
export function copilotReply(file) {
  let content = "";
  let summary = "";
  try {
    for (const line of tailLines(file, "events.jsonl")) {
      if (!line) continue;
      const row = JSON.parse(line);
      if (row.agentId) continue;
      if (row.type === "user.message" || row.type === "assistant.turn_start") break;
      if (row.type === "session.task_complete" && !summary) {
        summary = text(row.data?.summary);
      } else if (row.type === "assistant.message") {
        if (!content) content = text(row.data?.content);
        if (!summary) {
          const done = list(row.data?.toolRequests).findLast((req) => req?.name === "task_complete");
          summary = text(done?.arguments?.summary);
        }
      }
    }
  } catch {
    // Missing, truncated or unreadable transcript. Still report completion.
  }
  if (content && summary && content !== summary) return `${content}\n\n${summary}`;
  return content || summary;
}

export function stopReply(tool, file) {
  if (tool === "copilot") return copilotReply(file);
  if (tool === "agy") return agyReply(file);
  return "";
}
