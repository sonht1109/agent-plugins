// The statusline in a long-running tool process (pi, OpenCode, Codex CLI).
// The tool asks for lines on each screen update, so a render must be fast and must not wait.
// Thus the config is read again only when its file changes, and git runs in the background.
import * as fs from "node:fs";
import { gitCommandsFor, loadConfig } from "./config.mjs";
import { EMPTY_GIT, getGitInfo } from "./git.mjs";
import { cacheDir, configFile } from "./paths.mjs";
import { renderLines } from "./render.mjs";
import { detectRuntime } from "./runtime.mjs";
import { widgetSpec } from "./widgets/registry.mjs";

const CONFIG_CHECK_MS = 1000;
const GIT_TTL_MS = 2000;
// No process waits for this git run, so it can take longer than in the render script.
const GIT_TIMEOUT_MS = 3000;
const RUNTIME_TTL_MS = 10_000;

// Null when no enabled runtime widget is in the config. Else true when one of them shows the version.
function runtimeNeed(config) {
  const widgets = config.lines.flat().filter((w) => w.enabled && widgetSpec(w.type)?.runtime);
  if (widgets.length === 0) return null;
  return widgets.some((w) => w.options.displayVersion !== false);
}

function fileStamp(file) {
  try {
    const stat = fs.statSync(file);
    return `${stat.mtimeMs}:${stat.size}`;
  } catch {
    return "missing";
  }
}

/**
 * A statusline for one tool process.
 * `onUpdate` is called when new git data comes, so the tool can draw again.
 */
export function createLiveStatusline({
  env = process.env,
  onUpdate = () => {},
  getGit = getGitInfo,
  getRuntime = detectRuntime,
} = {}) {
  let config;
  let stamp;
  let checkedAt = 0;
  let git = { key: "", info: { ...EMPTY_GIT, hidden: true }, at: 0, running: false };
  let runtime = { key: "", info: null, at: 0, running: false };

  function currentConfig(now) {
    if (config && now - checkedAt < CONFIG_CHECK_MS) return config;
    checkedAt = now;
    const file = configFile(env);
    const next = fileStamp(file);
    if (!config || next !== stamp) {
      stamp = next;
      config = loadConfig(file).config;
    }
    return config;
  }

  // Returns the last git data at once. When it is old, a refresh starts in the background.
  function gitFor(cwd, needed, now) {
    if (needed.length === 0) return { ...EMPTY_GIT };
    const key = `${cwd}\0${needed.join(",")}`;
    // Hide the git widgets until the first data for this folder comes.
    if (git.key !== key) git = { key, info: { ...EMPTY_GIT, hidden: true }, at: 0, running: false };
    if (!git.running && now - git.at >= GIT_TTL_MS) {
      const state = git;
      state.running = true;
      getGit(cwd, needed, { cacheDir: cacheDir(env), now, timeoutMs: GIT_TIMEOUT_MS })
        .then((info) => {
          if (git !== state) return;
          const changed = JSON.stringify(info) !== JSON.stringify(state.info);
          state.info = info;
          state.at = Date.now();
          if (changed) onUpdate();
        })
        .catch(() => {
          state.at = Date.now();
        })
        .finally(() => {
          state.running = false;
        });
    }
    return git.info;
  }

  // The same as gitFor, for the project runtime. The version commands can take one second.
  function runtimeFor(cwd, withVersion, now) {
    if (withVersion === null || !cwd) return null;
    const key = `${cwd}\0${withVersion}`;
    if (runtime.key !== key) runtime = { key, info: null, at: 0, running: false };
    if (!runtime.running && now - runtime.at >= RUNTIME_TTL_MS) {
      const state = runtime;
      state.running = true;
      Promise.resolve()
        .then(() => getRuntime(cwd, withVersion))
        .then((info) => {
          if (runtime !== state) return;
          const changed = JSON.stringify(info) !== JSON.stringify(state.info);
          state.info = info;
          if (changed) onUpdate();
        })
        .catch(() => {})
        .finally(() => {
          state.at = Date.now();
          state.running = false;
        });
    }
    return runtime.info;
  }

  return {
    /** True when the config is on. A tool can then keep its own footer when it is off. */
    enabled(now = Date.now()) {
      return currentConfig(now).enabled;
    },
    /**
     * The lines for `data`. Never throws.
     * Options: `width`, `themeFg` (pi theme colors), and `colorLevel` (default: the config value).
     */
    render(data, { width, themeFg, colorLevel, flexSeparator, now = Date.now() } = {}) {
      try {
        const cfg = currentConfig(now);
        if (!cfg.enabled) return [];
        const withGit = {
          ...data,
          git: gitFor(data.cwd, gitCommandsFor(cfg), now),
          runtime: runtimeFor(data.cwd, runtimeNeed(cfg), now),
        };
        const level = colorLevel ?? (env.NO_COLOR ? "none" : cfg.terminal.colorLevel);
        return renderLines(cfg, withGit, { width, colorLevel: level, themeFg, flexSeparator });
      } catch {
        return ["agent-statusline: error"];
      }
    },
  };
}
