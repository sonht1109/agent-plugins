// agent-guards doctor: show the version, the config in use, and the install state
// of each tool. It never prints secret values or keyword values.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AGENTIGNORE_FILE,
  configDir,
  copilotHooksFile,
  copilotLauncherDir,
  globalFile,
  packageRoot,
  SECRETMASK_CONFIG_FILE,
  stateDir,
} from "../core/paths.mjs";
import { loadConfig } from "../core/secretmask/engine.mjs";
import {
  AGY_HOOK_NAME,
  claudePlugin,
  isOurPlugin,
  onPath,
  piPackageInstalled,
  PROJECT_HOOKS_FILE,
  readAgyHooks,
  readOpencodeConfig,
} from "./install.mjs";

const count = (value) => (Array.isArray(value) ? value.length : 0);

function packageVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(packageRoot(), "package.json"), "utf8"))
      .version;
  } catch {
    return "unknown";
  }
}

function git(cwd, args) {
  return spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
}

/**
 * A project secretmask config holds keywords. It must not go into git.
 * Returns a warning, or "" when the file is safe or not in a git repo.
 */
export function projectConfigWarning(cwd) {
  const file = path.join(cwd, SECRETMASK_CONFIG_FILE);
  if (!fs.existsSync(file)) return "";
  if (git(cwd, ["rev-parse", "--is-inside-work-tree"]).status !== 0) return "";
  if (git(cwd, ["ls-files", "--error-unmatch", SECRETMASK_CONFIG_FILE]).status === 0)
    return `${file} is tracked by git. It can leak its keywords. Remove it from git and add it to .gitignore`;
  if (git(cwd, ["check-ignore", "-q", SECRETMASK_CONFIG_FILE]).status === 1)
    return `${file} is not ignored by git. It can leak its keywords. Add it to .gitignore`;
  return "";
}

function fileMentions(file, words) {
  try {
    const text = fs.readFileSync(file, "utf8");
    return words.some((w) => text.includes(w));
  } catch {
    return false;
  }
}

const KIT_HOOK_NAMES = ["agentignore-guard.mjs", "vibeguard.mjs", "secretmask.mjs"];

function copilotState(cwd, warnings) {
  const lines = [];
  const hooksFile = copilotHooksFile();
  const rootFile = path.join(copilotLauncherDir(), "package-root");
  if (fs.existsSync(hooksFile)) {
    let root = "";
    try {
      root = fs.readFileSync(rootFile, "utf8").trim();
    } catch {
      // The launcher is missing.
    }
    if (!root || !fs.existsSync(path.join(root, "adapters", "copilot"))) {
      lines.push(`user hooks: ${hooksFile} (broken: package not found at "${root}")`);
      warnings.push(`Copilot hooks point to a missing package. Run "agent-guards install copilot" again`);
    } else if (root !== packageRoot()) {
      lines.push(`user hooks: ${hooksFile} (package: ${root})`);
    } else {
      lines.push(`user hooks: ${hooksFile}`);
    }
  } else {
    lines.push("user hooks: not installed");
  }
  const projectFile = path.join(cwd, PROJECT_HOOKS_FILE);
  if (fs.existsSync(projectFile)) lines.push(`project hooks: ${projectFile}`);
  const kitHooks = path.join(cwd, ".github", "hooks", "hooks.json");
  if (
    (fs.existsSync(hooksFile) || fs.existsSync(projectFile)) &&
    fileMentions(kitHooks, KIT_HOOK_NAMES)
  ) {
    warnings.push(`${kitHooks} also runs guard hooks. The guards run twice`);
  }
  return lines.join("; ");
}

function claudeState(cwd, warnings) {
  if (!onPath("claude")) return "claude CLI not found";
  const plugin = claudePlugin();
  if (!plugin) return "plugin not installed";
  if (plugin.enabled === false) {
    warnings.push(`The Claude Code plugin is disabled, so no guard runs. Run "agent-guards install claude"`);
    return "plugin installed (disabled)";
  }
  const settings = path.join(cwd, ".claude", "settings.json");
  if (fileMentions(settings, KIT_HOOK_NAMES))
    warnings.push(`${settings} also runs guard hooks. The guards run twice`);
  return "plugin installed";
}

/** The package folder in an agy hook command, or "" when it has none. */
function agyHookRoot(command) {
  const m = /"([^"]+)\/adapters\/agy\/[a-z-]+\.mjs"/.exec(String(command ?? ""));
  if (!m) return "";
  return m[1].replace(/^\$HOME(?=\/)/, os.homedir()).replace(/\\(["\\$`])/g, "$1");
}

function agyState(warnings) {
  const { file, config, error } = readAgyHooks();
  if (error) return `cannot check ${file}: ${error}`;
  const entry = config?.[AGY_HOOK_NAME];
  if (!entry) return onPath("agy") ? `not in ${file}` : "agy CLI not found";
  if (entry.enabled === false) {
    warnings.push(`The agy hook "${AGY_HOOK_NAME}" is disabled, so no guard runs. Run "agent-guards install agy"`);
    return `hooks in ${file} (disabled)`;
  }
  const root = agyHookRoot(entry.SessionStart?.[0]?.command);
  if (!root || !fs.existsSync(path.join(root, "adapters", "agy"))) {
    warnings.push(`agy hooks point to a missing package. Run "agent-guards install agy" again`);
    return `hooks in ${file} (broken: package not found at "${root}")`;
  }
  if (root !== packageRoot()) return `hooks in ${file} (package: ${root})`;
  return `hooks in ${file}`;
}

function opencodeState() {
  const { file, config, error } = readOpencodeConfig();
  if (error) return `cannot check ${file}: ${error}`;
  if (!config) return "not configured";
  const listed = ["plugin", "plugins"].some(
    (key) => Array.isArray(config[key]) && config[key].some(isOurPlugin),
  );
  return listed ? `plugin in ${file}` : `not in ${file}`;
}

function piState() {
  if (!onPath("pi")) return "pi CLI not found";
  return piPackageInstalled() ? "package installed" : "package not installed";
}

/** @returns {{ lines: string[], warnings: string[] }} */
export function doctor({ cwd = process.cwd() } = {}) {
  const warnings = [];
  const lines = [];
  lines.push(`agent-guards ${packageVersion()}`, `  package: ${packageRoot()}`, "");

  const ignoreFile = globalFile(AGENTIGNORE_FILE);
  const ignoreExists = fs.existsSync(ignoreFile);
  lines.push("Config");
  lines.push(`  config dir: ${configDir()}`);
  lines.push(`  agentignore: ${ignoreFile}${ignoreExists ? "" : " (missing)"}`);

  const config = loadConfig(cwd);
  const patterns = config.patterns ?? {};
  lines.push(
    `  secretmask config: ${config.loadedFrom || "none (built-in secret rules only)"}`,
    `    enabled: ${config.enabled ? "yes" : "no"}, keywords: ${count(patterns.keywords)}, ` +
      `regex: ${count(patterns.regex)}, exclude: ${count(patterns.exclude)}`,
  );
  let sessions = 0;
  try {
    sessions = fs.readdirSync(stateDir()).filter((f) => f.endsWith(".json")).length;
  } catch {
    // The state dir does not exist yet.
  }
  lines.push(`  state dir: ${stateDir()} (${sessions} session files)`, "");
  if (!ignoreExists || !fs.existsSync(globalFile(SECRETMASK_CONFIG_FILE)))
    warnings.push(`Global config files are missing. Run "agent-guards init"`);

  const projectWarning = projectConfigWarning(cwd);
  if (projectWarning) warnings.push(projectWarning);

  lines.push("Tools");
  lines.push(`  claude: ${claudeState(cwd, warnings)}`);
  lines.push(`  copilot: ${copilotState(cwd, warnings)}`);
  lines.push(`  agy: ${agyState(warnings)}`);
  lines.push(`  opencode: ${opencodeState()}`);
  lines.push(`  pi: ${piState()}`);

  return { lines, warnings };
}