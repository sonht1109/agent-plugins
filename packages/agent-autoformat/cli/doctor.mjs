// agent-autoformat doctor: show the version and the install state of each tool.
import * as fs from "node:fs";
import path from "node:path";
import {
  cacheDir,
  copilotHooksFile,
  listDir,
  packageRoot,
} from "../core/paths.mjs";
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

// The old kit format hooks format on each edit. Tell the user when both are on.
const KIT_HOOK_NAMES = ["format-edits.js", "prettier.sh", "prettier.ts"];

function packageVersion() {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(packageRoot(), "package.json"), "utf8"),
    ).version;
  } catch {
    return "unknown";
  }
}

/** Adds a warning when the copy of a tool is older than this CLI. */
function olderWarning(warnings, what, version, fix) {
  const cli = packageVersion();
  if (version && cli !== "unknown" && compareVersions(version, cli) < 0)
    warnings.push(
      `${what} is ${version}, older than agent-autoformat ${cli}. Run "${fix}"`,
    );
}

const versionText = (version) => `version ${version || "unknown"}`;

function fileMentions(file, words) {
  try {
    const text = fs.readFileSync(file, "utf8");
    return words.some((w) => text.includes(w));
  } catch {
    return false;
  }
}

function copilotState(cwd, warnings) {
  const lines = [];
  const hooksFile = copilotHooksFile();
  if (fs.existsSync(hooksFile)) {
    const root = copilotPackageRoot();
    if (!root || !fs.existsSync(path.join(root, "adapters", "copilot"))) {
      lines.push(
        `user hooks: ${hooksFile} (broken: package not found at "${root}")`,
      );
      warnings.push(
        'Copilot hooks point to a missing package. Run "agent-autoformat install copilot" again',
      );
    } else {
      const version = readVersion(root);
      olderWarning(
        warnings,
        "The package of the Copilot hooks",
        version,
        "agent-autoformat update copilot",
      );
      const other = root !== packageRoot() ? ` (package: ${root})` : "";
      lines.push(`user hooks: ${hooksFile}${other}, ${versionText(version)}`);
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
    warnings.push(
      `${kitHooks} also runs format hooks. Files can be formatted more than one time`,
    );
  }
  return lines.join("; ");
}

function claudeState(cwd, warnings) {
  if (!onPath("claude")) return "claude CLI not found";
  const plugin = claudePlugin();
  if (!plugin) return "plugin not installed";
  olderWarning(
    warnings,
    "The Claude Code plugin",
    plugin.version,
    "agent-autoformat update claude",
  );
  if (plugin.enabled === false) {
    warnings.push(
      'The Claude Code plugin is disabled, so no format runs. Run "agent-autoformat install claude"',
    );
    return `plugin installed (disabled), ${versionText(plugin.version)}`;
  }
  const settings = path.join(cwd, ".claude", "settings.json");
  if (fileMentions(settings, KIT_HOOK_NAMES))
    warnings.push(
      `${settings} also runs format hooks. Files can be formatted more than one time`,
    );
  return `plugin installed, ${versionText(plugin.version)}`;
}

function codexState(warnings) {
  const { file, root, complete, error } = readCodexHooks();
  if (error) return `cannot check ${file}: ${error}`;
  if (!root) return onPath("codex") ? `not in ${file}` : "codex CLI not found";
  if (
    !complete ||
    !fs.existsSync(path.join(root, "adapters/codex/format-edits.mjs")) ||
    !fs.existsSync(path.join(root, "bin/global-node.sh"))
  ) {
    warnings.push(
      'Codex hooks are incomplete or point to a missing package. Run "agent-autoformat install codex"',
    );
    return `hooks in ${file} (broken)`;
  }
  const version = readVersion(root);
  olderWarning(
    warnings,
    "The package of the Codex hooks",
    version,
    "agent-autoformat update codex",
  );
  return `hooks in ${file}, ${versionText(version)}. Verify trust in /hooks`;
}

function agyState(warnings) {
  const { file, config, error } = readAgyHooks();
  if (error) return `cannot check ${file}: ${error}`;
  const entry = config?.[AGY_HOOK_NAME];
  if (!entry) return onPath("agy") ? `not in ${file}` : "agy CLI not found";
  if (entry.enabled === false) {
    warnings.push(
      `The agy hook "${AGY_HOOK_NAME}" is disabled, so no format runs. Run "agent-autoformat install agy"`,
    );
    return `hooks in ${file} (disabled)`;
  }
  const root = agyHookRoot(entry.Stop?.[0]?.command);
  if (!root || !fs.existsSync(path.join(root, "adapters", "agy"))) {
    warnings.push(
      'agy hooks point to a missing package. Run "agent-autoformat install agy" again',
    );
    return `hooks in ${file} (broken: package not found at "${root}")`;
  }
  const version = readVersion(root);
  olderWarning(
    warnings,
    "The package of the agy hooks",
    version,
    "agent-autoformat update agy",
  );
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
  olderWarning(
    warnings,
    "The OpenCode plugin",
    version,
    "agent-autoformat update opencode",
  );
  return `plugin in ${file}, ${versionText(version)}`;
}

function piState(warnings) {
  if (!onPath("pi")) return "pi CLI not found";
  if (!piPackageInstalled()) return "package not installed";
  const version = readVersion(piPackageRoot());
  olderWarning(
    warnings,
    "The Pi package",
    version,
    "agent-autoformat update pi",
  );
  return `package installed, ${versionText(version)}`;
}

function pendingCount() {
  try {
    return fs.readdirSync(listDir()).filter((name) => name.endsWith(".list"))
      .length;
  } catch {
    return 0;
  }
}

/** @returns {{ lines: string[], warnings: string[] }} */
export function doctor({ cwd = process.cwd() } = {}) {
  const warnings = [];
  const lines = [];
  lines.push(
    `agent-autoformat ${packageVersion()}`,
    `  package: ${packageRoot()}`,
    "",
  );
  lines.push("Cache");
  lines.push(`  cache dir: ${cacheDir()}`);
  lines.push(`  pending lists: ${pendingCount()}`, "");

  lines.push("Tools");
  lines.push(`  claude: ${claudeState(cwd, warnings)}`);
  lines.push(`  copilot: ${copilotState(cwd, warnings)}`);
  lines.push(`  codex: ${codexState(warnings)}`);
  lines.push(`  agy: ${agyState(warnings)}`);
  lines.push(`  opencode: ${opencodeState(warnings)}`);
  lines.push(`  pi: ${piState(warnings)}`);

  return { lines, warnings };
}
