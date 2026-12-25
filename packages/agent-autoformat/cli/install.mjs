// agent-autoformat install|uninstall: add or remove the format hook in each agent tool.
// Each tool is set up on its own. A failure in one tool does not stop the others.
// Each run gives the same result when you run it again.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  agyConfigDir,
  agyHooksFile,
  codexHooksFile,
  copilotHome,
  copilotHooksFile,
  copilotLauncherDir,
  opencodeConfigDir,
  PACKAGE_NAME,
  packageRoot,
  piSettingsFile,
} from "../core/paths.mjs";

export const TOOLS = ["claude", "codex", "copilot", "agy", "opencode", "pi"];
export const MARKETPLACE = "agent-plugins";
export const MARKETPLACE_SOURCE = "sonht1109/agent-plugins";
export const CLAUDE_PLUGIN = `agent-autoformat@${MARKETPLACE}`;
export const PI_SOURCE = `npm:${PACKAGE_NAME}`;
export const PROJECT_HOOKS_FILE = path.join(
  ".github",
  "hooks",
  "agent-autoformat.json",
);
const OPENCODE_LINE = `"plugins": ["${PACKAGE_NAME}"]`;

const result = (tool, status, message) => ({ tool, status, message });

/** True when an executable file with this name is in a PATH folder. */
export function onPath(cmd) {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    try {
      fs.accessSync(path.join(dir, cmd), fs.constants.X_OK);
      return true;
    } catch {
      // Not in this folder.
    }
  }
  return false;
}

export function run(cmd, args) {
  return spawnSync(cmd, args, { encoding: "utf8", timeout: 300_000 });
}

export function lastLines(r) {
  const text = `${r.stderr ?? ""}\n${r.stdout ?? ""}`.trim();
  const tail = text.split("\n").slice(-3).join(" ").trim();
  return tail || r.error?.message || `exit ${r.status}`;
}

function runJson(cmd, args) {
  const r = run(cmd, args);
  if (r.status !== 0) return null;
  try {
    return JSON.parse(r.stdout);
  } catch {
    return null;
  }
}

function writeFileIfChanged(file, text, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let current = null;
  try {
    current = fs.readFileSync(file, "utf8");
  } catch {
    // The file does not exist yet.
  }
  if (current !== text) fs.writeFileSync(file, text);
  if (mode !== undefined) fs.chmodSync(file, mode);
}

const writeError = (err) =>
  `${err.code ?? "ERROR"}: cannot write ${err.path ?? ""}`.trim();

// ---------------------------------------------------------------------------
// Claude Code
// ---------------------------------------------------------------------------

/** The user-scope plugin entry from `claude plugin list --json`, or null. */
export function claudePlugin() {
  const list = runJson("claude", ["plugin", "list", "--json"]);
  if (!Array.isArray(list)) return null;
  return (
    list.find(
      (p) => p?.id === CLAUDE_PLUGIN && (p.scope ?? "user") === "user",
    ) ?? null
  );
}

function installClaude() {
  if (!onPath("claude"))
    return result("claude", "skipped", "claude CLI not found");
  const markets = runJson("claude", [
    "plugin",
    "marketplace",
    "list",
    "--json",
  ]);
  if (
    !Array.isArray(markets) ||
    !markets.some((m) => m?.name === MARKETPLACE)
  ) {
    const r = run("claude", [
      "plugin",
      "marketplace",
      "add",
      MARKETPLACE_SOURCE,
    ]);
    if (r.status !== 0)
      return result(
        "claude",
        "failed",
        `marketplace add failed: ${lastLines(r)}`,
      );
  }
  const plugin = claudePlugin();
  if (plugin && plugin.enabled === false) {
    const r = run("claude", [
      "plugin",
      "enable",
      CLAUDE_PLUGIN,
      "--scope",
      "user",
    ]);
    if (r.status !== 0)
      return result(
        "claude",
        "failed",
        `plugin enable failed: ${lastLines(r)}`,
      );
    return result(
      "claude",
      "ok",
      `enabled ${CLAUDE_PLUGIN}. Restart Claude Code`,
    );
  }
  if (plugin)
    return result("claude", "ok", `${CLAUDE_PLUGIN} is already installed`);
  const r = run("claude", ["plugin", "install", CLAUDE_PLUGIN]);
  if (r.status !== 0)
    return result("claude", "failed", `plugin install failed: ${lastLines(r)}`);
  return result(
    "claude",
    "ok",
    `installed ${CLAUDE_PLUGIN}. Restart Claude Code`,
  );
}

function uninstallClaude() {
  if (!onPath("claude"))
    return result("claude", "skipped", "claude CLI not found");
  if (!claudePlugin())
    return result("claude", "ok", `${CLAUDE_PLUGIN} is not installed`);
  const r = run("claude", ["plugin", "uninstall", CLAUDE_PLUGIN]);
  if (r.status !== 0)
    return result(
      "claude",
      "failed",
      `plugin uninstall failed: ${lastLines(r)}`,
    );
  // The marketplace stays, because other plugins can come from it.
  return result("claude", "ok", `uninstalled ${CLAUDE_PLUGIN}`);
}

// ---------------------------------------------------------------------------
// GitHub Copilot
// ---------------------------------------------------------------------------

/** A shell word for the path. A path in the home folder starts with $HOME. */
function shellPath(file) {
  const home = os.homedir();
  const escape = (s) => s.replace(/["\\$`]/g, "\\$&");
  if (file.startsWith(home + path.sep))
    return `"$HOME/${escape(file.slice(home.length + 1))}"`;
  return `"${escape(file)}"`;
}

// Copilot CLI denies the tool call when a preToolUse hook fails. A project hooks
// file can be in a repo where the user has no launcher, so a missing launcher
// gives a warning and exit 0.
const FAIL_SAFE =
  '[ -f "$1" ] && exec sh "$@"; echo "agent-autoformat: launcher not found: $1. Run agent-autoformat install copilot." >&2';

export function copilotHooks(
  launcher = path.join(copilotLauncherDir(), "launch.sh"),
) {
  const hook = (mode, matcher) => ({
    type: "command",
    command: `sh -c '${FAIL_SAFE}' sh ${shellPath(launcher)} ${mode}`,
    ...(matcher ? { matcher } : {}),
    cwd: ".",
    timeoutSec: mode === "record" ? 10 : 60,
  });
  return {
    version: 1,
    hooks: {
      preToolUse: [hook("commit", "Bash")],
      postToolUse: [
        hook("record", "edit|create|apply_patch|Edit|Write|MultiEdit"),
      ],
      agentStop: [hook("flush")],
      sessionEnd: [hook("flush")],
    },
  };
}

export const isNpxPath = (dir) => dir.split(path.sep).includes("_npx");

function installCopilot({ project, cwd }) {
  const root = packageRoot();
  if (isNpxPath(root)) {
    return result(
      "copilot",
      "failed",
      `the package runs from an npx cache (${root}), which can be removed at any time. ` +
        `Run "npm i -g ${PACKAGE_NAME}" first, then "agent-autoformat install copilot"`,
    );
  }
  if (!project && !onPath("copilot") && !fs.existsSync(copilotHome()))
    return result(
      "copilot",
      "skipped",
      `copilot CLI not found and ${copilotHome()} does not exist`,
    );

  const target = project
    ? path.join(cwd, PROJECT_HOOKS_FILE)
    : copilotHooksFile();
  try {
    const launcherDir = copilotLauncherDir();
    const launcher = path.join(launcherDir, "launch.sh");
    writeFileIfChanged(
      launcher,
      fs.readFileSync(
        path.join(root, "adapters", "copilot", "launch.sh"),
        "utf8",
      ),
      0o755,
    );
    writeFileIfChanged(path.join(launcherDir, "package-root"), `${root}\n`);
    writeFileIfChanged(
      target,
      `${JSON.stringify(copilotHooks(launcher), null, 2)}\n`,
    );
  } catch (err) {
    return result("copilot", "failed", writeError(err));
  }
  return result("copilot", "ok", `wrote ${target}`);
}

function uninstallCopilot({ project, cwd }) {
  const targets = project
    ? [path.join(cwd, PROJECT_HOOKS_FILE)]
    : [copilotHooksFile(), copilotLauncherDir()];
  const found = targets.filter((t) => fs.existsSync(t));
  if (!found.length) return result("copilot", "ok", "not installed");
  try {
    for (const t of found) fs.rmSync(t, { recursive: true, force: true });
  } catch (err) {
    return result(
      "copilot",
      "failed",
      `${err.code ?? "ERROR"}: cannot remove ${err.path ?? ""}`,
    );
  }
  const note = project
    ? ""
    : `. Projects with ${PROJECT_HOOKS_FILE} need "agent-autoformat uninstall copilot --project"`;
  return result("copilot", "ok", `removed ${found.join(", ")}${note}`);
}

// ---------------------------------------------------------------------------
// agy (Antigravity CLI)
// ---------------------------------------------------------------------------

/** The key of our entry in the agy hooks.json. Each top-level key is one named hook. */
export const AGY_HOOK_NAME = "agent-autoformat";

export function agyHooks(root = packageRoot()) {
  const node = shellPath(path.join(root, "bin", "global-node.sh"));
  const hook = (mode) => ({
    type: "command",
    command: `sh ${node} node ${shellPath(path.join(root, "adapters", "agy", "format-edits.mjs"))} ${mode}`,
    timeout: mode === "record" ? 10 : 60,
  });
  return {
    PreToolUse: [{ matcher: "run_command", hooks: [hook("commit")] }],
    PostToolUse: [{ matcher: "*", hooks: [hook("record")] }],
    Stop: [hook("flush")],
  };
}

/** The package folder in an agy hook command, or "" when it has none. */
export function agyHookRoot(command) {
  const m = /"([^"]+)\/adapters\/agy\/format-edits\.mjs"/.exec(
    String(command ?? ""),
  );
  if (!m) return "";
  return m[1]
    .replace(/^\$HOME(?=\/)/, os.homedir())
    .replace(/\\(["\\$`])/g, "$1");
}

/** Reads the agy user hooks.json. A file that does not parse is not edited. */
export function readAgyHooks() {
  return readHooksFile(agyHooksFile());
}

function readHooksFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return { file, config: null };
    return { file, error: err.code ?? err.message };
  }
  try {
    // agy accepts a file with a byte order mark.
    const config = JSON.parse(text.replace(/^\u{FEFF}/u, ""));
    if (!config || typeof config !== "object" || Array.isArray(config))
      return { file, error: "the file is not a JSON object" };
    return { file, config };
  } catch {
    return { file, error: "the file has comments or is not valid JSON" };
  }
}

function installAgy() {
  const root = packageRoot();
  if (isNpxPath(root)) {
    return result(
      "agy",
      "failed",
      `the package runs from an npx cache (${root}), which can be removed at any time. ` +
        `Run "npm i -g ${PACKAGE_NAME}" first, then "agent-autoformat install agy"`,
    );
  }
  if (!onPath("agy") && !fs.existsSync(agyConfigDir()))
    return result(
      "agy",
      "skipped",
      `agy CLI not found and ${agyConfigDir()} does not exist`,
    );
  const { file, config, error } = readAgyHooks();
  if (error)
    return result(
      "agy",
      "skipped",
      `cannot edit ${file}: ${error}. Add the "${AGY_HOOK_NAME}" hook by hand`,
    );
  const next = { ...config, [AGY_HOOK_NAME]: agyHooks(root) };
  try {
    writeFileIfChanged(file, `${JSON.stringify(next, null, 2)}\n`);
  } catch (err) {
    return result("agy", "failed", writeError(err));
  }
  return result("agy", "ok", `wrote the "${AGY_HOOK_NAME}" hook in ${file}`);
}

function uninstallAgy() {
  const { file, config, error } = readAgyHooks();
  if (error) return result("agy", "skipped", `cannot edit ${file}: ${error}`);
  if (!config || !(AGY_HOOK_NAME in config))
    return result("agy", "ok", "not installed");
  const { [AGY_HOOK_NAME]: _ours, ...rest } = config;
  try {
    // Remove the file only when our hook was its last entry.
    if (Object.keys(rest).length)
      fs.writeFileSync(file, `${JSON.stringify(rest, null, 2)}\n`);
    else fs.rmSync(file, { force: true });
  } catch (err) {
    return result(
      "agy",
      "failed",
      `${err.code ?? "ERROR"}: cannot change ${err.path ?? file}`,
    );
  }
  return result(
    "agy",
    "ok",
    `removed the "${AGY_HOOK_NAME}" hook from ${file}`,
  );
}

// Codex CLI shares hooks.json with other tools. Identify individual commands,
// including ones in a group the user has extended with their own handlers.
const CODEX_EVENTS = {
  PreToolUse: { mode: "commit", matcher: "^Bash$", timeout: 60 },
  PostToolUse: { mode: "record", matcher: "^apply_patch$", timeout: 10 },
  Stop: { mode: "flush", timeout: 60 },
  SubagentStop: { mode: "flush", timeout: 60 },
};

function codexCommand(root, event) {
  const spec = CODEX_EVENTS[event];
  return (
    `sh ${shellPath(path.join(root, "bin/global-node.sh"))} node ` +
    `${shellPath(path.join(root, "adapters/codex/format-edits.mjs"))} ${spec.mode}`
  );
}

function codexHookRoot(handler) {
  if (handler?.type !== "command" || typeof handler.command !== "string")
    return "";
  const match =
    /^sh "(.+)\/bin\/global-node\.sh" node "(.+)\/adapters\/codex\/format-edits\.mjs" (record|flush|commit)$/.exec(
      handler.command,
    );
  if (!match || match[1] !== match[2]) return "";
  return match[1]
    .replace(/^\$HOME(?=\/)/, os.homedir())
    .replace(/\\(["\\$`])/g, "$1");
}

export function readCodexHooks() {
  const { file, config, error } = readHooksFile(codexHooksFile());
  if (error) return { file, error };
  const hooks = config?.hooks;
  if (
    hooks !== undefined &&
    (!hooks || typeof hooks !== "object" || Array.isArray(hooks))
  )
    return { file, error: "hooks must be an object" };
  const roots = [];
  for (const event of Object.keys(CODEX_EVENTS)) {
    const groups = hooks?.[event];
    if (groups === undefined) continue;
    if (
      !Array.isArray(groups) ||
      groups.some((group) => !Array.isArray(group?.hooks))
    )
      return { file, error: `invalid ${event} hook groups` };
    roots.push(
      groups.flatMap((group) => group.hooks.map(codexHookRoot)).find(Boolean),
    );
  }
  const root = roots.find(Boolean);
  return {
    file,
    config,
    root,
    complete:
      Boolean(root) &&
      roots.length === Object.keys(CODEX_EVENTS).length &&
      roots.every((r) => r === root),
  };
}

function changeCodex(installing) {
  const { file, config, root, error } = readCodexHooks();
  if (error) return result("codex", "failed", `cannot edit ${file}: ${error}`);
  if (installing) {
    if (!onPath("codex") && !fs.existsSync(path.dirname(file)))
      return result("codex", "skipped", "codex CLI not found");
    if (isNpxPath(packageRoot()))
      return result(
        "codex",
        "failed",
        `cannot install hooks from an npx cache. Run "npm i -g ${PACKAGE_NAME}" first`,
      );
  } else if (!root) return result("codex", "ok", "not installed");

  const next = config ?? {};
  const hooks = (next.hooks ??= {});
  for (const [event, spec] of Object.entries(CODEX_EVENTS)) {
    const groups = [];
    for (const group of hooks[event] ?? []) {
      const kept = group.hooks.filter((handler) => !codexHookRoot(handler));
      if (kept.length === group.hooks.length) groups.push(group);
      else if (kept.length) groups.push({ ...group, hooks: kept });
    }
    if (installing) {
      groups.push({
        ...(spec.matcher ? { matcher: spec.matcher } : {}),
        hooks: [
          {
            type: "command",
            command: codexCommand(packageRoot(), event),
            timeout: spec.timeout,
          },
        ],
      });
    }
    if (groups.length) hooks[event] = groups;
    else delete hooks[event];
  }
  if (Object.keys(hooks).length || Object.keys(next).length > 1)
    writeFileIfChanged(file, `${JSON.stringify(next, null, 2)}\n`);
  else fs.rmSync(file);
  return result(
    "codex",
    "ok",
    installing
      ? `wrote ${file}. Review and trust the hooks in Codex /hooks`
      : `removed agent-autoformat from ${file}`,
  );
}

// ---------------------------------------------------------------------------
// OpenCode
// ---------------------------------------------------------------------------

export const pluginName = (entry) =>
  typeof entry === "string"
    ? entry
    : Array.isArray(entry)
      ? String(entry[0] ?? "")
      : typeof entry?.package === "string"
        ? entry.package
        : "";

export const isOurPlugin = (entry) => {
  const name = pluginName(entry);
  return name === PACKAGE_NAME || name.startsWith(`${PACKAGE_NAME}@`);
};

/**
 * Reads the global OpenCode config. A file with comments does not parse as JSON.
 * Such a file is not edited, so that its comments stay.
 */
export function readOpencodeConfig() {
  const dir = opencodeConfigDir();
  const file = path.join(dir, "opencode.json");
  const jsonc = path.join(dir, "opencode.jsonc");
  if (!fs.existsSync(file) && fs.existsSync(jsonc))
    return { file: jsonc, error: "the file is JSONC" };
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return { file, config: null };
    return { file, error: err.code ?? err.message };
  }
  try {
    const config = JSON.parse(text);
    if (!config || typeof config !== "object" || Array.isArray(config))
      return { file, error: "the file is not a JSON object" };
    return { file, config };
  } catch {
    return { file, error: "the file has comments or is not valid JSON" };
  }
}

function installOpencode() {
  const dir = opencodeConfigDir();
  if (!onPath("opencode") && !fs.existsSync(dir))
    return result(
      "opencode",
      "skipped",
      `opencode not found and ${dir} does not exist`,
    );
  const { file, config, error } = readOpencodeConfig();
  if (error)
    return result(
      "opencode",
      "skipped",
      `${file} not changed: ${error}. Add this line to it: ${OPENCODE_LINE}`,
    );
  const next = config ?? { $schema: "https://opencode.ai/config.json" };
  // OpenCode reads both keys. Keep the old "plugin" key only when the file uses it.
  const key = Array.isArray(next.plugins)
    ? "plugins"
    : Array.isArray(next.plugin)
      ? "plugin"
      : "plugins";
  if (next[key] !== undefined && !Array.isArray(next[key]))
    return result(
      "opencode",
      "skipped",
      `${file} not changed: "${key}" is not a list. Add this line to it: ${OPENCODE_LINE}`,
    );
  const list = next[key] ?? [];
  if (list.some(isOurPlugin))
    return result("opencode", "ok", `already in ${file}`);
  next[key] = [...list, PACKAGE_NAME];
  try {
    writeFileIfChanged(file, `${JSON.stringify(next, null, 2)}\n`);
  } catch (err) {
    return result("opencode", "failed", writeError(err));
  }
  return result("opencode", "ok", `added ${PACKAGE_NAME} to ${file}`);
}

function uninstallOpencode() {
  const { file, config, error } = readOpencodeConfig();
  if (error)
    return result(
      "opencode",
      "skipped",
      `${file} not changed: ${error}. Remove ${PACKAGE_NAME} from its plugin list`,
    );
  if (!config) return result("opencode", "ok", "not installed");
  let changed = false;
  for (const key of ["plugin", "plugins"]) {
    if (!Array.isArray(config[key])) continue;
    const kept = config[key].filter((entry) => !isOurPlugin(entry));
    if (kept.length !== config[key].length) {
      config[key] = kept;
      changed = true;
    }
  }
  if (!changed) return result("opencode", "ok", "not installed");
  try {
    writeFileIfChanged(file, `${JSON.stringify(config, null, 2)}\n`);
  } catch (err) {
    return result("opencode", "failed", writeError(err));
  }
  return result("opencode", "ok", `removed ${PACKAGE_NAME} from ${file}`);
}

// ---------------------------------------------------------------------------
// Pi
// ---------------------------------------------------------------------------

/** Our package source in the Pi settings, for example "npm:@sonht1109/agent-autoformat", or "". */
export function piPackageSource() {
  try {
    const settings = JSON.parse(fs.readFileSync(piSettingsFile(), "utf8"));
    for (const p of settings?.packages ?? []) {
      const source = typeof p === "string" ? p : p?.source;
      if (
        source === PI_SOURCE ||
        String(source ?? "").startsWith(`${PI_SOURCE}@`)
      )
        return source;
    }
  } catch {
    // No settings file, or it does not parse.
  }
  return "";
}

export const piPackageInstalled = () => Boolean(piPackageSource());

function installPi() {
  if (!onPath("pi")) return result("pi", "skipped", "pi CLI not found");
  if (piPackageInstalled())
    return result("pi", "ok", `${PI_SOURCE} is already installed`);
  const r = run("pi", ["install", PI_SOURCE]);
  if (r.status !== 0)
    return result("pi", "failed", `pi install failed: ${lastLines(r)}`);
  return result("pi", "ok", `installed ${PI_SOURCE}`);
}

function uninstallPi() {
  if (!onPath("pi")) return result("pi", "skipped", "pi CLI not found");
  if (!piPackageInstalled()) return result("pi", "ok", "not installed");
  const r = run("pi", ["remove", PI_SOURCE]);
  if (r.status !== 0)
    return result("pi", "failed", `pi remove failed: ${lastLines(r)}`);
  return result("pi", "ok", `removed ${PI_SOURCE}`);
}

// ---------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------

const ACTIONS = {
  install: {
    claude: installClaude,
    codex: () => changeCodex(true),
    copilot: installCopilot,
    agy: installAgy,
    opencode: installOpencode,
    pi: installPi,
  },
  uninstall: {
    claude: uninstallClaude,
    codex: () => changeCodex(false),
    copilot: uninstallCopilot,
    agy: uninstallAgy,
    opencode: uninstallOpencode,
    pi: uninstallPi,
  },
};

async function apply(
  action,
  tool,
  { project = false, cwd = process.cwd() } = {},
) {
  if (project && tool !== "copilot")
    return result(tool, "skipped", "--project is only for copilot");
  try {
    return ACTIONS[action][tool]({ project, cwd });
  } catch (err) {
    return result(tool, "failed", err?.message ?? String(err));
  }
}

/** @returns {Promise<{ tool: string, status: "ok" | "skipped" | "failed", message: string }>} */
export const install = (tool, options) => apply("install", tool, options);
export const uninstall = (tool, options) => apply("uninstall", tool, options);

/** Runs the action for one tool or for "all". Returns one result for each tool. */
export async function runAction(action, target, options = {}) {
  const tools = target === "all" ? TOOLS : [target];
  const results = [];
  for (const tool of tools) results.push(await apply(action, tool, options));
  return results;
}
