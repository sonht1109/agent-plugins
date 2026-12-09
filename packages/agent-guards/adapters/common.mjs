// Small I/O helpers for the command-hook adapters.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export async function readStdin() {
  if (process.stdin.isTTY) return "";
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

/** True when the module at metaUrl is the script that node started. */
export function isEntry(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return (
      realpathSync(process.argv[1]) === realpathSync(fileURLToPath(metaUrl))
    );
  } catch {
    return false;
  }
}

/** Runs main() for a hook script. A hook script always exits 0. */
export async function runHook(main, label) {
  try {
    await main();
  } catch (err) {
    process.stderr.write(`${label} error: ${err?.message ?? err}\n`);
  }
  process.exit(0);
}
