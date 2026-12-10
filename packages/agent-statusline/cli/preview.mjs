// Preview: render the statusline for sample data. The `preview` command and the config UI use it.
import * as fs from "node:fs";
import { buildData } from "../core/data.mjs";
import { EMPTY_GIT, GIT_COMMANDS, getGitInfo, refreshInBackground } from "../core/git.mjs";
import { cacheDir } from "../core/paths.mjs";
import { renderLines } from "../core/render.mjs";
import { statusline } from "../core/statusline.mjs";
import { sampleInput } from "./sample.mjs";

/**
 * The `preview` command. Renders the config file with sample input, or with the JSON in `inputFile`.
 * Returns `{ code, text }` or `{ code, error }`.
 */
export async function runPreview({ inputFile, width, env = process.env } = {}) {
  let text;
  if (inputFile) {
    try {
      text = fs.readFileSync(inputFile, "utf8");
    } catch (err) {
      return { code: 1, error: `cannot read ${inputFile}: ${err.code ?? err.message}` };
    }
  } else {
    text = JSON.stringify(sampleInput());
  }
  // Without a width, statusline() finds the width itself.
  const options = width ? { width, env } : { env };
  return { code: 0, text: await statusline(text, options) };
}

/**
 * Sample data for the config UI, with git data for `cwd`.
 * Git runs one time here. It reads all git values, because the user can add any git widget later.
 */
export async function previewData({ cwd = process.cwd(), env = process.env, now = Date.now() } = {}) {
  const data = buildData(sampleInput(cwd, now), env, now);
  try {
    const dir = cacheDir(env);
    const needed = Object.keys(GIT_COMMANDS);
    const onTimeout = () => refreshInBackground(dir, data.cwd, needed, now);
    data.git = await getGitInfo(data.cwd, needed, { cacheDir: dir, now, onTimeout });
  } catch {
    data.git = { ...EMPTY_GIT, hidden: true };
  }
  return data;
}

/** The preview lines for a config. The colors follow the config, or none with NO_COLOR. */
export function previewLines(config, data, { width, env = process.env } = {}) {
  const colorLevel = env.NO_COLOR ? "none" : config.terminal.colorLevel;
  return renderLines(config, data, { width, colorLevel });
}
