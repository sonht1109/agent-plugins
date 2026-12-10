// agent-statusline init: create the config file.
import * as fs from "node:fs";
import { loadPresets, presetConfig } from "../core/config.mjs";
import { configFile } from "../core/paths.mjs";
import { errorText, writeFileAtomic } from "./files.mjs";

/**
 * Options: `preset`, `force`, `env`.
 * Returns `{ status: "created" | "exists" | "failed", file, message }`.
 */
export function init({ preset, force = false, env = process.env } = {}) {
  const file = configFile(env);
  if (!force && fs.existsSync(file)) return { status: "exists", file, message: "use --force to replace it" };

  const name = preset ?? "default";
  if (!Object.hasOwn(loadPresets(), name)) {
    return { status: "failed", file, message: `unknown preset "${name}". Presets: ${Object.keys(loadPresets()).join(", ")}` };
  }

  try {
    writeFileAtomic(file, `${JSON.stringify(presetConfig(name), null, 2)}\n`);
  } catch (err) {
    return { status: "failed", file, message: errorText(err) };
  }
  return { status: "created", file, message: `preset ${name}` };
}
