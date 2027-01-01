// agent-guards init: create the missing global config from the example.
// A file that exists is never changed.
import * as fs from "node:fs";
import path from "node:path";
import {
  configDir,
  masterKeyFile,
  packageRoot,
  SECRETMASK_CONFIG_FILE,
} from "../core/paths.mjs";
import { ensureMasterKey } from "../core/secretmask/storage.mjs";

export const CONFIG_FILES = [
  // The secretmask config can hold secret keywords. Keep it private.
  {
    example: "secretmask.config.json.example",
    name: SECRETMASK_CONFIG_FILE,
    mode: 0o600,
  },
];

/**
 * @param {{ dir?: string }} [options]
 * @returns {{ file: string, status: "created" | "kept" | "failed", error?: string }[]}
 */
export function init({ dir = configDir() } = {}) {
  const results = [];
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch (err) {
    return CONFIG_FILES.map((f) => ({
      file: path.join(dir, f.name),
      status: "failed",
      error: `${err.code ?? "ERROR"}: cannot create ${dir}`,
    }));
  }
  for (const f of CONFIG_FILES) {
    const file = path.join(dir, f.name);
    const source = path.join(packageRoot(), "examples", f.example);
    try {
      fs.copyFileSync(source, file, fs.constants.COPYFILE_EXCL);
      fs.chmodSync(file, f.mode);
      results.push({ file, status: "created" });
    } catch (err) {
      if (err.code === "EEXIST") results.push({ file, status: "kept" });
      else
        results.push({ file, status: "failed", error: err.code ?? err.message });
    }
  }
  try {
    const { created } = ensureMasterKey();
    results.push({ file: masterKeyFile(), status: created ? "created" : "kept" });
  } catch {
    results.push({ file: masterKeyFile(), status: "failed", error: "Cannot open or create a private master key" });
  }
  return results;
}
