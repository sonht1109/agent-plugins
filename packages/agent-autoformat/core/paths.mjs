// Cache and install paths of agent-autoformat.
// Each function reads the environment when it is called.
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PACKAGE_NAME = "@sonht1109/agent-autoformat";

// The XDG spec says that a relative value is not valid. Ignore it.
function xdgDir(name) {
  const value = process.env[name];
  return value && path.isAbsolute(value) ? value : "";
}

export function cacheDir() {
  const env = process.env.AGENT_AUTOFORMAT_CACHE_DIR;
  if (env) return path.resolve(env);
  const xdg = xdgDir("XDG_CACHE_HOME");
  if (xdg) return path.join(xdg, "agent-autoformat");
  return path.join(os.homedir(), ".cache", "agent-autoformat");
}

/** The folder that holds the file lists of the active sessions. */
export function listDir() {
  return path.join(cacheDir(), "edits");
}

export function codexHooksFile() {
  const dir = process.env.CODEX_HOME;
  return path.join(
    dir ? path.resolve(dir) : path.join(os.homedir(), ".codex"),
    "hooks.json",
  );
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
  return path.join(copilotHooksDir(), "agent-autoformat");
}

export function copilotHooksFile() {
  return path.join(copilotHooksDir(), "agent-autoformat.json");
}

/** The shared agy (Antigravity CLI) config folder. agy reads user hooks from it. */
export function agyConfigDir() {
  return path.join(os.homedir(), ".gemini", "config");
}

export function agyHooksFile() {
  return path.join(agyConfigDir(), "hooks.json");
}

export function opencodeConfigDir() {
  const xdg = process.env.XDG_CONFIG_HOME;
  return xdg && path.isAbsolute(xdg)
    ? path.join(xdg, "opencode")
    : path.join(os.homedir(), ".config", "opencode");
}

export function piSettingsFile() {
  const dir =
    process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent");
  return path.join(dir, "settings.json");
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
