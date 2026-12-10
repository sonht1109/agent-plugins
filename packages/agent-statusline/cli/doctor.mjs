// agent-statusline doctor: check the config, the Claude Code settings, and the render time.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { loadConfig } from "../core/config.mjs";
import { PI_COLOR_MAP } from "../core/colors.mjs";
import { claudeSettingsFile, configFile, renderScript } from "../core/paths.mjs";
import { widgetSpec } from "../core/widgets/registry.mjs";
import { isRecord, readJson } from "./files.mjs";
import { isOurCommand } from "./install.mjs";
import { sampleInput } from "./sample.mjs";

const COLOR_KEYS = ["fg", "bg", "warningFg", "warningBg", "dangerFg", "dangerBg"];

// A program cannot read the terminal font, so the user checks these glyphs.
// They are a powerline arrow, a Font Awesome icon, and a Material Design icon (Nerd Font v3 or later).
export const FONT_GLYPHS = ["\u{e0b0}", "\u{f07c}", "\u{f035b}"];

/** Warnings about the config: ignored icon mode, widgets with no data, unknown types, pi colors. */
export function configWarnings(config) {
  const warnings = [];
  if (config.iconMode !== "nerd")
    warnings.push(`iconMode "${config.iconMode}" is ignored. Icons are always Nerd Font icons`);
  const piColors = new Set();
  config.lines.forEach((line, index) => {
    for (const widget of line) {
      if (!widget.enabled) continue;
      if (widgetSpec(widget.type)?.noData)
        warnings.push(`widget "${widget.type}" (line ${index + 1}) has no data in Claude Code and shows nothing`);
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

/** The script path in our statusLine command, or null. */
export function scriptPath(command) {
  if (!isOurCommand(command)) return null;
  return /"([^"]*render\.mjs)"/.exec(command)?.[1] ?? command.replace(/^node\s+/, "").trim();
}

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
  const enabled = config.lines.flat().filter((w) => w.enabled).length;
  lines.push(`widgets   ${enabled} enabled on ${config.lines.length} lines`);
  warnings.push(...configWarnings(config));

  const settingsFile = claudeSettingsFile(env);
  const settings = readJson(settingsFile);
  let script = renderScript();
  if (settings.error) {
    lines.push(`settings  ${settingsFile}: error`);
    warnings.push(settings.error);
  } else {
    const entry = isRecord(settings.value) ? settings.value.statusLine : undefined;
    if (entry === undefined) {
      lines.push(`settings  ${settingsFile}: no statusLine. Run "agent-statusline install claude"`);
    } else if (!isOurCommand(entry?.command)) {
      lines.push(`settings  ${settingsFile}: statusLine is not from agent-statusline`);
    } else {
      lines.push(`settings  ${settingsFile}: ok`);
      const installed = scriptPath(entry.command);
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

  lines.push(`script    ${script}`);
  if (runs > 0) {
    const { min, max, failure } = timeRenders(script, env, runs);
    lines.push(`render    ${runs} runs: min ${min.toFixed(0)} ms, max ${max.toFixed(0)} ms`);
    if (failure) warnings.push(`render failed: ${failure}`);
  }
  return { lines, warnings };
}
