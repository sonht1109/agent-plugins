// agent-statusline init: create the config file.
import * as fs from "node:fs";
import { loadPresets, presetConfig } from "../core/config.mjs";
import { configFile, piFooterFile } from "../core/paths.mjs";
import { errorText, writeFileAtomic } from "./files.mjs";

/**
 * Options: `fromPi` (copy the pi-footer config), `piFile`, `preset`, `force`, `env`.
 * Returns `{ status: "created" | "exists" | "failed", file, message }`.
 */
export function init({ fromPi = false, piFile, preset, force = false, env = process.env } = {}) {
  const file = configFile(env);
  if (!force && fs.existsSync(file)) return { status: "exists", file, message: "use --force to replace it" };

  let text;
  let source;
  if (fromPi) {
    const src = piFile ?? piFooterFile(env);
    try {
      text = fs.readFileSync(src, "utf8");
      JSON.parse(text);
    } catch (err) {
      const why = err.code === "ENOENT" ? "not found" : err.code ? `${err.code}` : `not valid JSON (${err.message})`;
      return { status: "failed", file, message: `cannot copy ${src}: ${why}` };
    }
    if (!text.endsWith("\n")) text += "\n";
    source = `copied from ${src}`;
  } else {
    const name = preset ?? "default";
    if (!Object.hasOwn(loadPresets(), name)) {
      return { status: "failed", file, message: `unknown preset "${name}". Presets: ${Object.keys(loadPresets()).join(", ")}` };
    }
    text = `${JSON.stringify(presetConfig(name), null, 2)}\n`;
    source = `preset ${name}`;
  }

  try {
    writeFileAtomic(file, text);
  } catch (err) {
    return { status: "failed", file, message: errorText(err) };
  }
  return { status: "created", file, message: source };
}
