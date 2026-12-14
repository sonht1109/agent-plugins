// One statusline run: Claude Code, agy, or GitHub Copilot CLI JSON in, text out.
import * as fs from "node:fs";
import { gitCommandsFor, loadConfig, needsCopilotQuota } from "./config.mjs";
import { getCopilotQuota } from "./copilot-quota.mjs";
import { EMPTY_GIT, getGitInfo, refreshInBackground } from "./git.mjs";
import { cacheDir, configFile } from "./paths.mjs";
import { copilotRateLimits } from "./rate-limits.mjs";
import { renderLines } from "./render.mjs";
import { STDIN_SOURCES } from "./sources/index.mjs";

export const BAD_INPUT = "agent-statusline: bad input";

/**
 * The terminal width, or undefined when it is not known.
 * Claude Code reads stdout through a pipe, so try COLUMNS and then the controlling terminal.
 */
export async function terminalWidth(env) {
  const columns = Number(env.COLUMNS);
  if (Number.isInteger(columns) && columns > 0) return columns;
  try {
    const { default: tty } = await import("node:tty");
    const stream = new tty.WriteStream(fs.openSync("/dev/tty", "w"));
    const width = stream.columns;
    stream.destroy();
    return width > 0 ? width : undefined;
  } catch {
    return undefined;
  }
}

function hasFlex(config) {
  return config.lines.some((line) => line.some((w) => w.enabled && w.type === "flex-separator"));
}

/**
 * Never throws. Returns the text to print.
 * Options: `env`, `now`, `source` (`claude`, `agy`, or `copilot`, default `claude`), and `width`
 * (when not given, it is found only if a flex-separator needs it).
 */
export async function statusline(stdinText, options = {}) {
  const env = options.env ?? process.env;
  const now = options.now ?? Date.now();
  const source = options.source ?? "claude";
  const build = STDIN_SOURCES[source] ?? STDIN_SOURCES.claude;
  let input;
  try {
    input = JSON.parse(stdinText);
  } catch {
    return BAD_INPUT;
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) return BAD_INPUT;

  try {
    const { config } = loadConfig(configFile(env));
    if (!config.enabled) return "";
    const data = build(input, env, now);
    const needed = gitCommandsFor(config);
    const dir = needed.length || (source === "copilot" && needsCopilotQuota(config)) ? cacheDir(env) : null;
    if (needed.length) {
      const onTimeout = () => refreshInBackground(dir, data.cwd, needed, now);
      data.git = await getGitInfo(data.cwd, needed, { cacheDir: dir, now, onTimeout });
    } else {
      data.git = { ...EMPTY_GIT };
    }
    if (source === "copilot" && needsCopilotQuota(config)) {
      const fetchQuota = options.getCopilotQuota ?? getCopilotQuota;
      const quota = await fetchQuota({ cacheDir: dir, now, env });
      data.copilotQuota = quota;
      data.rateLimits = copilotRateLimits(quota);
    }
    const colorLevel = env.NO_COLOR ? "none" : config.terminal.colorLevel;
    let width = options.width;
    if (!("width" in options)) width = data.terminalWidth ?? (hasFlex(config) ? await terminalWidth(env) : undefined);
    return renderLines(config, data, { width, colorLevel }).join("\n");
  } catch {
    return "agent-statusline: error";
  }
}
