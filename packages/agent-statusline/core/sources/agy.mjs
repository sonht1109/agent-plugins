// Change the agy (Antigravity CLI) statusline input into the data that widgets read.
// agy sends JSON in almost the same shape as Claude Code. Only the differences are here.
import * as fs from "node:fs";
import { buildData } from "../data.mjs";
import { agyTranscriptFile } from "../paths.mjs";
import { agyRateLimits } from "../rate-limits.mjs";

const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const str = (value) => (typeof value === "string" && value ? value : undefined);
const HEAD_BYTES = 4096;

/** The session cost. agy sends `{ total_usd }`, a number, or a Claude Code cost object. */
function costOf(cost) {
  return num(cost) ?? num(cost?.total_usd) ?? num(cost?.total_cost_usd) ?? num(cost?.estimated);
}

function parseCreatedAt(line) {
  try {
    const parsed = JSON.parse(line);
    const ms = typeof parsed?.created_at === "string" ? Date.parse(parsed.created_at) : NaN;
    return Number.isFinite(ms) ? ms : undefined;
  } catch {
    // First line can be longer than HEAD_BYTES. Read created_at only before the message content.
    const contentIndex = line.indexOf('"content"');
    const head = contentIndex === -1 ? line : line.slice(0, contentIndex);
    const match = /"created_at"\s*:\s*"([^"]+)"/.exec(head);
    if (!match) return undefined;
    const ms = Date.parse(match[1]);
    return Number.isFinite(ms) ? ms : undefined;
  }
}

function readTranscriptStartMs(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, "r");
    const buf = Buffer.allocUnsafe(HEAD_BYTES);
    const bytes = fs.readSync(fd, buf, 0, HEAD_BYTES, 0);
    if (bytes <= 0) return undefined;
    const text = buf.toString("utf8", 0, bytes);
    const newline = text.indexOf("\n");
    return parseCreatedAt(newline === -1 ? text : text.slice(0, newline));
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error.
      }
    }
  }
}

// agy statusLine payloads report .gemini/antigravity/brain, while agy CLI writes to .gemini/antigravity-cli/brain.
function transcriptCandidates(transcriptPath, sessionId, env) {
  const candidates = new Set();
  const given = str(transcriptPath);
  if (given) {
    candidates.add(given);
    const cliPath = given.replace(/([\\/]\.gemini[\\/])antigravity([\\/]brain[\\/])/, "$1antigravity-cli$2");
    if (cliPath !== given) candidates.add(cliPath);
  }
  const fallback = agyTranscriptFile(sessionId, env);
  if (fallback) candidates.add(fallback);
  return candidates;
}

function durationOf(input, sessionId, env, now) {
  const direct = num(input.cost?.total_duration_ms);
  if (direct !== undefined) return direct;
  for (const filePath of transcriptCandidates(input.transcript_path, sessionId, env)) {
    const startMs = readTranscriptStartMs(filePath);
    if (startMs !== undefined) return Math.max(0, now - startMs);
  }
  return undefined;
}

export function buildAgyData(input, env = process.env, now = Date.now()) {
  const data = buildData(input, env, now);
  const sessionId = str(input.conversation_id) ?? data.sessionId;
  const rateLimits = agyRateLimits(input.quota, input.model, now);
  return {
    ...data,
    provider: str(input.product) ?? "antigravity",
    thinkingLevel: str(input.model?.effort) ?? data.thinkingLevel,
    sessionId,
    sessionName: str(input.conversation_title) ?? data.sessionName,
    costUsd: costOf(input.cost),
    durationMs: durationOf(input, sessionId, env, now),
    usingSubscription: Boolean(str(input.plan_tier) || rateLimits),
    rateLimits,
    terminalWidth: num(input.terminal_width),
  };
}
