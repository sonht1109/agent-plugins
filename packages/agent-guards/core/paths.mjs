// Config, state, and install paths of agent-guards.
// Each function reads the environment when it is called, so a change to the
// environment has an effect at once.
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PACKAGE_NAME = "@sonht1109/agent-guards";
export const SECRETMASK_CONFIG_FILE = "secretmask.config.json";

// The XDG spec says that a relative value is not valid. Ignore it.
function xdgDir(name) {
  const value = process.env[name];
  return value && path.isAbsolute(value) ? value : "";
}

export function configDir() {
  const env = process.env.AGENT_GUARDS_CONFIG_DIR;
  if (env) return path.resolve(env);
  const xdg = xdgDir("XDG_CONFIG_HOME");
  if (xdg) return path.join(xdg, "agent-guards");
  return path.join(os.homedir(), ".config", "agent-guards");
}

export function globalFile(name) {
  return path.join(configDir(), name);
}

export function masterKeyFile() {
  const data = xdgDir("XDG_DATA_HOME") || path.join(os.homedir(), ".local", "share");
  return path.join(data, "agent-guards", "master.key");
}

export function stateDir() {
  const env = process.env.SECRETMASK_STATE_DIR;
  if (env) return path.resolve(env);
  const xdg = xdgDir("XDG_CACHE_HOME");
  if (xdg) return path.join(xdg, "agent-guards", "secretmask");
  return path.join(os.homedir(), ".cache", "agent-guards", "secretmask");
}

export function codexHooksFile() {
  const dir = process.env.CODEX_HOME;
  return path.join(dir ? path.resolve(dir) : path.join(os.homedir(), ".codex"), "hooks.json");
}

export function copilotHome() {
  const env = process.env.COPILOT_HOME;
  return env ? path.resolve(env) : path.join(os.homedir(), ".copilot");
}

export function copilotHooksDir() {
  return path.join(copilotHome(), "hooks");
}

/** The folder that holds the Copilot launcher and the package-root file. */
export function copilotLauncherDir() {
  return path.join(copilotHooksDir(), "agent-guards");
}

export function copilotHooksFile() {
  return path.join(copilotHooksDir(), "agent-guards.json");
}

/** The shared agy (Antigravity CLI) config folder. agy reads user hooks from it. */
export function agyConfigDir() {
  return path.join(os.homedir(), ".gemini", "config");
}

export function agyHooksFile() {
  return path.join(agyConfigDir(), "hooks.json");
}

let cachedRoot = "";

/**
 * The package root. The search starts at the real path of this file, so a
 * symlinked install (node_modules, plugin cache) gives the real folder.
 */
export function packageRoot() {
  if (cachedRoot) return cachedRoot;
  const self = fs.realpathSync(fileURLToPath(import.meta.url));
  let dir = path.dirname(self);
  for (;;) {
    try {
      const pkg = JSON.parse(
        fs.readFileSync(path.join(dir, "package.json"), "utf8"),
      );
      if (pkg?.name === PACKAGE_NAME) return (cachedRoot = dir);
    } catch {
      // No package.json here, or it does not parse. Go up one level.
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  // The package.json is missing. This file is in <root>/core.
  return (cachedRoot = path.resolve(path.dirname(self), ".."));
}
