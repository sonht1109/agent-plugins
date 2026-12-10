// Background git refresh. Started by refreshInBackground() when git is slower than the statusline timeout.
// Usage: node git-refresh.mjs <cacheDir> <cwd> <command...>
import * as fs from "node:fs";
import { GIT_COMMANDS, getGitInfo, lockFile, REFRESH_TIMEOUT_MS } from "./git.mjs";

const [cacheDir, cwd, ...args] = process.argv.slice(2);
const needed = args.filter((cmd) => Object.hasOwn(GIT_COMMANDS, cmd));

if (cacheDir && cwd && needed.length) {
  try {
    await getGitInfo(cwd, needed, { cacheDir, ttlMs: 0, timeoutMs: REFRESH_TIMEOUT_MS });
  } finally {
    fs.rmSync(lockFile(cacheDir, cwd), { force: true });
  }
}
