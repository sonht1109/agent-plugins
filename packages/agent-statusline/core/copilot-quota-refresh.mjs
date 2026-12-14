// Background Copilot quota refresh. Started by refreshCopilotQuotaInBackground() when the cache is old.
// Usage: node copilot-quota-refresh.mjs <cacheDir>
import * as fs from "node:fs";
import { lockFile, refreshCopilotQuota } from "./copilot-quota.mjs";

const [cacheDir] = process.argv.slice(2);

if (cacheDir) {
  try {
    await refreshCopilotQuota({ cacheDir });
  } finally {
    fs.rmSync(lockFile(cacheDir), { force: true });
  }
}
