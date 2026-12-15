// Config, cache, and install paths. Each function reads `env` when it is called.
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PACKAGE_NAME = "@sonht1109/agent-statusline";

// The XDG spec says that a relative value is not valid. Ignore it.
function xdgDir(env, name) {
  const value = env[name];
  return value && path.isAbsolute(value) ? value : "";
}

function homeDir(env) {
  return env.HOME && path.isAbsolute(env.HOME) ? env.HOME : os.homedir();
}

export function configDir(env = process.env) {
  const xdg = xdgDir(env, "XDG_CONFIG_HOME");
  return path.join(xdg || path.join(homeDir(env), ".config"), "agent-statusline");
}

export function configFile(env = process.env) {
  if (env.AGENT_STATUSLINE_CONFIG) return path.resolve(env.AGENT_STATUSLINE_CONFIG);
  return path.join(configDir(env), "config.json");
}

/** The file that keeps the old statusLine of a tool, so uninstall can put it back. */
export function backupFile(env = process.env, tool = "claude") {
  return path.join(configDir(env), `${tool}-statusline.backup.json`);
}

export function cacheDir(env = process.env) {
  const xdg = xdgDir(env, "XDG_CACHE_HOME");
  return path.join(xdg || path.join(homeDir(env), ".cache"), "agent-statusline");
}

export function claudeSettingsFile(env = process.env) {
  const dir = env.CLAUDE_CONFIG_DIR ? path.resolve(env.CLAUDE_CONFIG_DIR) : path.join(homeDir(env), ".claude");
  return path.join(dir, "settings.json");
}

export function agySettingsFile(env = process.env) {
  return path.join(homeDir(env), ".gemini", "antigravity-cli", "settings.json");
}

export function agyTranscriptFile(conversationId, env = process.env) {
  if (typeof conversationId !== "string" || !/^[a-zA-Z0-9._-]+$/.test(conversationId)) return undefined;
  if (conversationId === "." || conversationId === "..") return undefined;
  return path.join(
    homeDir(env),
    ".gemini",
    "antigravity-cli",
    "brain",
    conversationId,
    ".system_generated",
    "logs",
    "transcript.jsonl",
  );
}

/** The GitHub Copilot CLI user settings. Copilot keeps its files in $COPILOT_HOME (default ~/.copilot). */
export function copilotSettingsFile(env = process.env) {
  const dir = env.COPILOT_HOME ? path.resolve(env.COPILOT_HOME) : path.join(homeDir(env), ".copilot");
  return path.join(dir, "settings.json");
}

export function piSettingsFile(env = process.env) {
  const dir = env.PI_CODING_AGENT_DIR ? path.resolve(env.PI_CODING_AGENT_DIR) : path.join(homeDir(env), ".pi", "agent");
  return path.join(dir, "settings.json");
}

/** The OpenCode TUI config. OpenCode reads TUI plugins from cli.json, not from opencode.json. */
export function opencodeCliFile(env = process.env) {
  const xdg = xdgDir(env, "XDG_CONFIG_HOME");
  return path.join(xdg || path.join(homeDir(env), ".config"), "opencode", "cli.json");
}

/** The real path of the package folder. */
export function packageRoot() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  try {
    return fs.realpathSync(root);
  } catch {
    return root;
  }
}

export function renderScript() {
  return path.join(packageRoot(), "bin", "render.mjs");
}
