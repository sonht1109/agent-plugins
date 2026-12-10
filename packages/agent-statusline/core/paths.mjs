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

export function configDir(env = process.env) {
  const xdg = xdgDir(env, "XDG_CONFIG_HOME");
  return path.join(xdg || path.join(os.homedir(), ".config"), "agent-statusline");
}

export function configFile(env = process.env) {
  if (env.AGENT_STATUSLINE_CONFIG) return path.resolve(env.AGENT_STATUSLINE_CONFIG);
  return path.join(configDir(env), "config.json");
}

export function backupFile(env = process.env) {
  return path.join(configDir(env), "claude-statusline.backup.json");
}

export function cacheDir(env = process.env) {
  const xdg = xdgDir(env, "XDG_CACHE_HOME");
  return path.join(xdg || path.join(os.homedir(), ".cache"), "agent-statusline");
}

export function claudeSettingsFile(env = process.env) {
  const dir = env.CLAUDE_CONFIG_DIR ? path.resolve(env.CLAUDE_CONFIG_DIR) : path.join(os.homedir(), ".claude");
  return path.join(dir, "settings.json");
}

export function piFooterFile(env = process.env) {
  if (env.PI_FOOTER_CONFIG) return path.resolve(env.PI_FOOTER_CONFIG);
  return path.join(os.homedir(), ".pi", "agent", "extensions", "pi-footer.json");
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
