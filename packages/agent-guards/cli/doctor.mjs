// agent-guards doctor: show the version, the config in use, and the install state
// of each tool. It never prints secret values or keyword values.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import {
  configDir,
  copilotHooksFile,
  globalFile,
  masterKeyFile,
  packageRoot,
  SECRETMASK_CONFIG_FILE,
  stateDir,
} from "../core/paths.mjs";
import { loadConfig } from "../core/secretmask/engine.mjs";
import { encryptedName, legacyName, readMasterKey } from "../core/secretmask/storage.mjs";
import {
  AGY_HOOK_NAME,
  agyHookRoot,
  claudePlugin,
  onPath,
  piPackageInstalled,
  PROJECT_HOOKS_FILE,
  readAgyHooks,
  readCodexHooks,
  readOpencodeConfig,
} from "./install.mjs";
import {
  compareVersions,
  copilotPackageRoot,
  opencodePackageRoot,
  opencodeSpec,
  piPackageRoot,
  readVersion,
} from "./update.mjs";

const count = (value) => (Array.isArray(value) ? value.length : 0);

function packageVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(packageRoot(), "package.json"), "utf8"))
      .version;
  } catch {
    return "unknown";
  }
}

/** Adds a warning when the copy of a tool is older than this CLI. */
function olderWarning(warnings, what, version, fix) {
  const cli = packageVersion();
  if (version && cli !== "unknown" && compareVersions(version, cli) < 0)
    warnings.push(`${what} is ${version}, older than agent-guards ${cli}. Run "${fix}"`);
}

const versionText = (version) => `version ${version || "unknown"}`;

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

function fileMentions(file, name) {
  try {
    const text = fs.readFileSync(file, "utf8");
    return text.includes(name);
  } catch {
    return false;
  }
}

export const RETIREMENT_NOTICE =
  "AgentIgnore retired in 0.5.0. Built-in file protections and .agentignore rules are no longer enforced. " +
  "Set file permissions separately, including for SecretMask config and state.";

function retiredRules(cwd) {
  const files = new Set([globalFile(".agentignore")]);
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    files.add(path.join(dir, ".agentignore"));
    if (dir === path.dirname(dir)) break;
  }
  return [...files].filter((file) => fs.existsSync(file));
}

function copilotState(cwd, warnings) {
  const lines = [];
  const hooksFile = copilotHooksFile();
  if (fs.existsSync(hooksFile)) {
    const root = copilotPackageRoot();
    if (!root || !fs.existsSync(path.join(root, "adapters", "copilot"))) {
      lines.push(`user hooks: ${hooksFile} (broken: package not found at "${root}")`);
      warnings.push(`Copilot hooks point to a missing package. Run "agent-guards install copilot" again`);
    } else {
      const version = readVersion(root);
      olderWarning(warnings, "The package of the Copilot hooks", version, "agent-guards update copilot");
      const other = root !== packageRoot() ? ` (package: ${root})` : "";
      lines.push(`user hooks: ${hooksFile}${other}, ${versionText(version)}`);
    }
  } else {
    lines.push("user hooks: not installed");
  }
  const projectFile = path.join(cwd, PROJECT_HOOKS_FILE);
  if (fs.existsSync(projectFile)) lines.push(`project hooks: ${projectFile}`);
  for (const [file, option] of [[hooksFile, ""], [projectFile, " --project"]]) {
    if (fileMentions(file, "agentignore"))
      warnings.push(`Retired hook in ${file}. Run "agent-guards install copilot${option}"`);
  }
  const kitHooks = path.join(cwd, ".github", "hooks", "hooks.json");
  if (
    (fs.existsSync(hooksFile) || fs.existsSync(projectFile)) &&
    fileMentions(kitHooks, "secretmask.mjs")
  ) {
    warnings.push(`${kitHooks} also runs guard hooks. SecretMask runs twice`);
  }
  return lines.join("; ");
}

function claudeState(cwd, warnings) {
  if (!onPath("claude")) return "claude CLI not found";
  const plugin = claudePlugin();
  if (!plugin) return "plugin not installed";
  olderWarning(warnings, "The Claude Code plugin", plugin.version, "agent-guards update claude");
  if (plugin.enabled === false) {
    warnings.push(`The Claude Code plugin is disabled, so no guard runs. Run "agent-guards install claude"`);
    return `plugin installed (disabled), ${versionText(plugin.version)}`;
  }
  const settings = path.join(cwd, ".claude", "settings.json");
  if (fileMentions(settings, "secretmask.mjs"))
    warnings.push(`${settings} also runs guard hooks. SecretMask runs twice`);
  return `plugin installed, ${versionText(plugin.version)}`;
}

function codexState(warnings) {
  const { file, root, complete, error } = readCodexHooks();
  if (error) return `cannot check ${file}: ${error}`;
  if (!root) return onPath("codex") ? `not in ${file}` : "codex CLI not found";
  if (!complete || !fs.existsSync(path.join(root, "adapters/codex/agent-guards.mjs")) ||
      !fs.existsSync(path.join(root, "bin/global-node.sh"))) {
    warnings.push('Codex hooks are incomplete or point to a missing package. Run "agent-guards install codex"');
    return `hooks in ${file} (broken)`;
  }
  const version = readVersion(root);
  olderWarning(warnings, "The package of the Codex hooks", version, "agent-guards update codex");
  return `hooks in ${file}, ${versionText(version)}. Verify trust in /hooks`;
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
  if (JSON.stringify(entry.PreToolUse ?? []).includes("agentignore.mjs"))
    warnings.push(`Retired hook in ${file}. Run "agent-guards install agy"`);
  const root = agyHookRoot(entry.SessionStart?.[0]?.command);
  if (!root || !fs.existsSync(path.join(root, "adapters", "agy"))) {
    warnings.push(`agy hooks point to a missing package. Run "agent-guards install agy" again`);
    return `hooks in ${file} (broken: package not found at "${root}")`;
  }
  const version = readVersion(root);
  olderWarning(warnings, "The package of the agy hooks", version, "agent-guards update agy");
  const other = root !== packageRoot() ? ` (package: ${root})` : "";
  return `hooks in ${file}${other}, ${versionText(version)}`;
}

function opencodeState(warnings) {
  const { file, config, error } = readOpencodeConfig();
  if (error) return `cannot check ${file}: ${error}`;
  if (!config) return "not configured";
  const spec = opencodeSpec(config);
  if (!spec) return `not in ${file}`;
  const version = readVersion(opencodePackageRoot(spec));
  if (!version) return `plugin in ${file}, not installed by OpenCode yet`;
  olderWarning(warnings, "The OpenCode plugin", version, "agent-guards update opencode");
  return `plugin in ${file}, ${versionText(version)}`;
}

function piState(warnings) {
  if (!onPath("pi")) return "pi CLI not found";
  if (!piPackageInstalled()) return "package not installed";
  const version = readVersion(piPackageRoot());
  olderWarning(warnings, "The Pi package", version, "agent-guards update pi");
  return `package installed, ${versionText(version)}`;
}

/** @returns {{ lines: string[], warnings: string[] }} */
export function doctor({ cwd = process.cwd() } = {}) {
  const warnings = [];
  const lines = [];
  lines.push(`agent-guards ${packageVersion()}`, `  package: ${packageRoot()}`, "");

  lines.push("Config");
  lines.push(`  config dir: ${configDir()}`);
  lines.push(`  ${RETIREMENT_NOTICE}`);
  for (const file of retiredRules(cwd)) warnings.push(`Inactive rule file: ${file}`);

  const config = loadConfig(cwd);
  const patterns = config.patterns ?? {};
  lines.push(
    `  secretmask config: ${config.loadedFrom || "none (built-in secret rules only)"}`,
    `    enabled: ${config.enabled ? "yes" : "no"}, keywords: ${count(patterns.keywords)}, ` +
      `regex: ${count(patterns.regex)}, exclude: ${count(patterns.exclude)}`,
  );
  let keyId;
  let keyStatus;
  try {
    keyId = readMasterKey()?.id;
    keyStatus = keyId ? "ready" : "missing, created automatically on first use";
  } catch {
    keyStatus = "invalid or inaccessible";
    warnings.push("Check master key contents, ownership and permissions (0600). The key will not be replaced.");
  }
  lines.push(`  master key: ${masterKeyFile()} (${keyStatus})`);
  try {
    const files = fs.readdirSync(stateDir());
    const legacy = files.filter((name) => legacyName.test(name)).length;
    const encrypted = files.filter((name) => encryptedName.test(name));
    const unavailable = encrypted.filter((name) => !name.endsWith("." + keyId + ".json")).length;
    lines.push(`  state dir: ${stateDir()} (${encrypted.length} encrypted, ${legacy} legacy)`);
    if (legacy) warnings.push("Legacy plaintext sessions remain. They migrate on use. Update older copies of agent-guards.");
    if (unavailable) warnings.push(`${unavailable} encrypted sessions do not match the current key. Read sources again for fresh placeholders.`);
  } catch (err) {
    lines.push(`  state dir: ${stateDir()} (${err.code === "ENOENT" ? "not created" : "inaccessible"})`);
  }
  lines.push("");
  if (!fs.existsSync(globalFile(SECRETMASK_CONFIG_FILE)))
    warnings.push(`Global SecretMask config is missing. Run "agent-guards init"`);

  const projectWarning = projectConfigWarning(cwd);
  if (projectWarning) warnings.push(projectWarning);

  lines.push("Tools");
  lines.push(`  claude: ${claudeState(cwd, warnings)}`);
  lines.push(`  copilot: ${copilotState(cwd, warnings)}`);
  lines.push(`  codex: ${codexState(warnings)}`);
  lines.push(`  agy: ${agyState(warnings)}`);
  lines.push(`  opencode: ${opencodeState(warnings)}`);
  lines.push(`  pi: ${piState(warnings)}`);

  return { lines, warnings };
}
