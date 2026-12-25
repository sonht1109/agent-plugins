// Shared command-hook entry point.
// Usage: format-edits.mjs record | flush | commit   (hook JSON on stdin)
import { handle } from "../core/format-edits.mjs";
import { normalizeEvent } from "../core/payload.mjs";
import { readStdin } from "./common.mjs";

/**
 * Runs one mode with the hook input from stdin.
 * @param {"record" | "flush" | "commit"} mode
 * @param {{ json?: boolean }} [options] json false prints the message to stderr
 * @returns {Promise<string>} the message for problems, or ""
 */
export async function runMode(mode, { json = true } = {}) {
  let raw = {};
  try {
    raw = JSON.parse(await readStdin());
  } catch {
    return "";
  }
  const event = normalizeEvent(raw);
  const message = await handle(mode, event);
  if (!message) return "";
  if (json) process.stdout.write(JSON.stringify({ systemMessage: message }));
  else process.stderr.write(message + "\n");
  return message;
}
