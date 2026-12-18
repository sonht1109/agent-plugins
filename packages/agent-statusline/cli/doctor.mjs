// agent-statusline doctor: check the config, the Claude Code settings, and the render time.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../core/config.mjs";
import { PI_COLOR_MAP } from "../core/colors.mjs";
import {
  agySettingsFile,
  claudeSettingsFile,
  configFile,
  copilotSettingsFile,
  opencodeCliFile,
  piSettingsFile,
  renderScript,
} from "../core/paths.mjs";
import { widgetSpec } from "../core/widgets/registry.mjs";
import { codexProvider } from "./codex.mjs";
import { isRecord, readJson } from "./files.mjs";
import { isOurCommand, onPath, opencodePluginInstalled, piPackages, scriptPath } from "./install.mjs";
import { sampleInput } from "./sample.mjs";
import { isOlder, opencodeSpec, piNpmRoot, piSource, readVersion } from "./update.mjs";

const COLOR_KEYS = ["fg", "bg", "warningFg", "warningBg", "dangerFg", "dangerBg"];

// A program cannot read the terminal font, so the user checks these glyphs.
// They are a powerline arrow, a Font Awesome icon, and a Material Design icon (Nerd Font v3 or later).
export const FONT_GLYPHS = ["\u{e0b0}", "\u{f07c}", "\u{f035b}"];

/** Warnings about the config: ignored icon mode, unknown types, pi colors. */
export function configWarnings(config) {
  const warnings = [];
  if (config.iconMode !== "nerd")
    warnings.push(`iconMode "${config.iconMode}" is ignored. Icons are always Nerd Font icons`);
  const piColors = new Set();
  config.lines.forEach((line, index) => {
    for (const widget of line) {
      if (!widget.enabled) continue;
      for (const key of COLOR_KEYS) {
        const value = widget.options[key];
        if (typeof value === "string" && value.startsWith("pi:")) piColors.add(value);
      }
    }
  });
  for (const type of new Set(config.unknownTypes)) warnings.push(`unknown widget type "${type}" is skipped`);
  for (const color of piColors) warnings.push(`color "${color}" shows as "${PI_COLOR_MAP[color.slice(3)]}"`);
  return warnings;
}

const CLI_VERSION = readVersion(path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));

/** The version text for a line. Adds a warning when the copy is older than this CLI. */
function copyVersion(tool, version, fix, warnings) {
  if (isOlder(version, CLI_VERSION))
    warnings.push(`the ${tool} copy is ${version}, older than agent-statusline ${CLI_VERSION}. Run "${fix}"`);
  return `, version ${version || "unknown"}`;
}

// The script is <root>/bin/render.mjs.
const scriptVersion = (script) => (script ? readVersion(path.dirname(path.dirname(script))) : "");

function timeRenders(script, env, runs) {
  const input = JSON.stringify(sampleInput());
  const times = [];
  let failure = null;
  for (let i = 0; i < runs; i += 1) {
    const start = process.hrtime.bigint();
    const r = spawnSync(process.execPath, [script], { input, env, encoding: "utf8", timeout: 10_000 });
    times.push(Number(process.hrtime.bigint() - start) / 1e6);
    if (r.status !== 0 || (r.stdout ?? "").startsWith("agent-statusline:")) {
      failure = (r.stdout || r.stderr || r.error?.message || `exit ${r.status}`).trim().split("\n")[0];
    }
  }
  return { min: Math.min(...times), max: Math.max(...times), failure };
}

// The agy or Copilot setup: a statusLine in a settings file. Not shown when the CLI is not on PATH
// and there is no settings file.
function settingsToolLine(tool, file, env, lines, warnings) {
  if (!onPath(tool, env) && !fs.existsSync(file)) return;
  const label = tool.padEnd(9);
  const settings = readJson(file);
  const entry = isRecord(settings.value) ? settings.value.statusLine : undefined;
  if (settings.error) {
    lines.push(`${label} ${file}: error`);
    warnings.push(settings.error);
  } else if (entry === undefined) {
    lines.push(`${label} ${file}: no statusLine. Run "agent-statusline install ${tool}"`);
  } else if (!isOurCommand(entry?.command)) {
    lines.push(`${label} ${file}: statusLine is not from agent-statusline`);
  } else {
    const installed = scriptPath(entry.command);
    const version = copyVersion(tool, scriptVersion(installed), `agent-statusline update ${tool}`, warnings);
    lines.push(`${label} ${file}: ok${version}`);
    if (installed && !fs.existsSync(installed))
      warnings.push(
        `the ${tool} statusLine script does not exist: ${installed}. Run "agent-statusline install ${tool}" again`,
      );
  }
}

// The agy, Copilot, pi, and OpenCode setup. A tool that is not on PATH and has no config is not shown.
function otherToolLines(env, lines, warnings) {
  settingsToolLine("agy", agySettingsFile(env), env, lines, warnings);
  settingsToolLine("copilot", copilotSettingsFile(env), env, lines, warnings);

  if (onPath("codex", env)) {
    const provider = codexProvider(env);
    if (provider.error) warnings.push(provider.error);
    if (provider.script) {
      const version = copyVersion("codex", readVersion(provider.root), "agent-statusline update codex", warnings);
      lines.push(`codex     MCP provider registered${version}. Check selection in /statusline`);
      if (provider.config && provider.config !== configFile(env))
        warnings.push('Codex uses a different config. Run "agent-statusline install codex" to use this one');
      if (path.isAbsolute(provider.command) && !fs.existsSync(provider.command))
        warnings.push('Missing Node executable for Codex. Run "agent-statusline install codex"');
      if (provider.disabled) warnings.push("The Codex MCP provider is disabled in config.toml");
      if (!fs.existsSync(provider.script))
        warnings.push(`Missing Codex provider: ${provider.script}. Run "agent-statusline install codex"`);
    } else if (provider.conflict) {
      lines.push("codex     another MCP server uses the agent-statusline name");
    } else if (!provider.error) {
      lines.push('codex     not installed. Run "agent-statusline install codex"');
    }
  }

  const piFile = piSettingsFile(env);
  if (onPath("pi", env) || fs.existsSync(piFile)) {
    const { ours, piFooter, error } = piPackages(env);
    if (error) {
      lines.push(`pi        ${piFile}: error`);
      warnings.push(error);
    } else if (!ours.length) {
      lines.push(`pi        ${piFile}: not installed. Run "agent-statusline install pi"`);
    } else {
      const source = piSource(env);
      const copy = source.startsWith("npm:") ? piNpmRoot(env) : source;
      const version = copyVersion("pi", readVersion(copy), "agent-statusline update pi", warnings);
      lines.push(`pi        ${piFile}: ok${version}`);
      if (piFooter) warnings.push("pi-footer is also installed in pi. Both replace the pi footer. Remove one of them");
    }
  }

  const ocFile = opencodeCliFile(env);
  if (onPath("opencode", env) || fs.existsSync(ocFile)) {
    const { installed, error } = opencodePluginInstalled(env);
    if (error) {
      lines.push(`opencode  ${ocFile}: error`);
      warnings.push(error);
    } else {
      const spec = installed ? opencodeSpec(env) : "";
      const state = !installed
        ? 'not installed. Run "agent-statusline install opencode"'
        : path.isAbsolute(spec)
          ? `ok${copyVersion("opencode", readVersion(spec), "agent-statusline update opencode", warnings)}`
          : `ok, npm package ${spec}`;
      lines.push(`opencode  ${ocFile}: ${state}`);
    }
  }
}

export function doctor({ env = process.env, runs = 5 } = {}) {
  const lines = [];
  const warnings = [];
  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  lines.push(`agent-statusline ${pkg.version}`);
  lines.push(`font      ${FONT_GLYPHS.join(" ")}  <- you must see 3 icons. Boxes or "?" mean no Nerd Font v3`);

  const file = configFile(env);
  const { config, source, error } = loadConfig(file);
  if (error) {
    lines.push(`config    ${file}: error, the default preset is used`);
    warnings.push(error);
  } else if (source === "default") {
    lines.push(`config    ${file}: missing, the default preset is used. Run "agent-statusline init"`);
  } else {
    lines.push(`config    ${file}: ok`);
  }
  const enabledWidgets = config.lines.flat().filter((w) => w.enabled);
  lines.push(`widgets   ${enabledWidgets.length} enabled on ${config.lines.length} lines`);
  const piOpencodeOnly = [
    ...new Set(
      enabledWidgets
        .filter((w) => {
          const tools = widgetSpec(w.type)?.tools;
          return tools?.every((t) => t === "pi" || t === "opencode");
        })
        .map((w) => w.type),
    ),
  ];
  if (piOpencodeOnly.length) lines.push(`          ${piOpencodeOnly.join(", ")}: data only in pi and OpenCode`);
  const copilotOnly = [
    ...new Set(enabledWidgets.filter((w) => widgetSpec(w.type)?.tools?.includes("copilot")).map((w) => w.type)),
  ];
  if (copilotOnly.length) lines.push(`          ${copilotOnly.join(", ")}: data only in Copilot CLI`);
  warnings.push(...configWarnings(config));

  const settingsFile = claudeSettingsFile(env);
  const settings = readJson(settingsFile);
  let script = renderScript();
  if (settings.error) {
    lines.push(`claude    ${settingsFile}: error`);
    warnings.push(settings.error);
  } else {
    const entry = isRecord(settings.value) ? settings.value.statusLine : undefined;
    if (entry === undefined) {
      lines.push(`claude    ${settingsFile}: no statusLine. Run "agent-statusline install claude"`);
    } else if (!isOurCommand(entry?.command)) {
      lines.push(`claude    ${settingsFile}: statusLine is not from agent-statusline`);
    } else {
      const installed = scriptPath(entry.command);
      const version = copyVersion("claude", scriptVersion(installed), "agent-statusline update claude", warnings);
      lines.push(`claude    ${settingsFile}: ok${version}`);
      if (installed && fs.existsSync(installed)) {
        script = installed;
      } else {
        warnings.push(
          `the statusLine script does not exist: ${installed}. A Node version change can cause this. ` +
            `Install the package again and run "agent-statusline install claude"`,
        );
      }
    }
  }

  otherToolLines(env, lines, warnings);

  lines.push(`script    ${script}`);
  if (runs > 0) {
    const { min, max, failure } = timeRenders(script, env, runs);
    lines.push(`render    ${runs} runs: min ${min.toFixed(0)} ms, max ${max.toFixed(0)} ms`);
    if (failure) warnings.push(`render failed: ${failure}`);
  }
  return { lines, warnings };
}
