import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeConfig } from "../core/config.mjs";
import { stripAnsi } from "../core/colors.mjs";
import { buildData } from "../core/data.mjs";
import { EMPTY_GIT } from "../core/git.mjs";
import { renderLines } from "../core/render.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CLI = path.join(ROOT, "bin", "agent-statusline.mjs");
export const RENDER = path.join(ROOT, "bin", "render.mjs");

// 2025-12-10T00:00:00Z. The fixtures use reset times relative to this.
export const NOW = 1765324800000;

export function fixture(name) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, "test", "fixtures", `${name}.json`), "utf8"));
}

export function tempDir(prefix = "agent-statusline-") {
  return fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), prefix));
}

/** Render one config line and return the first output line, without colors unless `colorLevel` is set. */
export function renderConfig(
  input,
  configInput,
  { env = {}, git = EMPTY_GIT, width, colorLevel = "none", data: more } = {},
) {
  const config = normalizeConfig({ separator: "space", ...configInput });
  const data = { ...buildData(input, env, NOW), ...more };
  data.git = git;
  const lines = renderLines(config, data, { width, colorLevel });
  return colorLevel === "none" ? lines.map(stripAnsi) : lines;
}

/** The output of one widget. */
export function renderWidget(type, options, input, extra = {}) {
  const { minimalist, ...rest } = extra;
  return renderConfig(input, { minimalist, lines: [[{ type, options }]] }, rest)[0] ?? "";
}
