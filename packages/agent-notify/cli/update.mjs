import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { fromNpx, runAction, tools } from "./install.mjs";

const latest = "@sonht1109/agent-notify@latest";
export const updateUsage = `agent-notify update [${tools.join("|")}|all] [--skip-global]`;

export function runUpdate(args) {
  const targets = args.filter((arg) => arg !== "--skip-global");
  const [tool = "all"] = targets;
  if (targets.length > 1 || (tool !== "all" && !tools.includes(tool))) {
    throw new Error(`Usage: ${updateUsage}`);
  }
  if (fromNpx) throw new Error(`Cannot update from an npx cache. Run npm i -g ${latest} first`);

  if (args.includes("--skip-global")) return runAction("update", tool);

  const npm = spawnSync("npm", ["i", "-g", latest], { stdio: "inherit" });
  if (npm.error || npm.status !== 0) {
    console.error(`npm i -g ${latest} failed`, npm.error?.message ?? `(exit ${npm.status})`);
    runAction("update", tool);
    return 1;
  }

  // npm may have replaced this CLI. Load the new hook definitions in a fresh process.
  const cli = fileURLToPath(new URL("../bin/agent-notify.mjs", import.meta.url));
  const child = spawnSync(process.execPath, [cli, "update", tool, "--skip-global"], { stdio: "inherit" });
  if (child.error) throw child.error;
  return child.status ?? 1;
}
