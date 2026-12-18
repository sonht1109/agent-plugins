// Preview: render the statusline for sample data. The `preview` command and the config UI use it.
import * as fs from "node:fs";
import { buildData } from "../core/data.mjs";
import { EMPTY_GIT, GIT_COMMANDS, getGitInfo, refreshInBackground } from "../core/git.mjs";
import { cacheDir } from "../core/paths.mjs";
import { renderLines } from "../core/render.mjs";
import { detectRuntime } from "../core/runtime.mjs";
import { statusline } from "../core/statusline.mjs";
import { sampleCodexInput, sampleInput } from "./sample.mjs";

/**
 * The `preview` command. Renders the config file with sample input, or with the JSON in `inputFile`.
 * Returns `{ code, text }` or `{ code, error }`.
 */
export async function runPreview({ inputFile, source = "claude", width, env = process.env } = {}) {
  let text;
  if (inputFile) {
    try {
      text = fs.readFileSync(inputFile, "utf8");
    } catch (err) {
      return { code: 1, error: `cannot read ${inputFile}: ${err.code ?? err.message}` };
    }
  } else {
    text = JSON.stringify(source === "codex" ? sampleCodexInput() : sampleInput());
  }
  // Without a width, statusline() finds the width itself.
  const options = width ? { width, env } : { env };
  return { code: 0, text: await statusline(text, { ...options, source }) };
}

// Sample values for the widgets that only pi and OpenCode have data for.
function sampleSessionData(now) {
  return {
    metrics: {
      userMessages: 4,
      assistantMessages: 9,
      toolResults: 12,
      compactions: 0,
      inputTokens: 48_000,
      outputTokens: 6_200,
      totalTokens: 310_000,
      firstMs: now - 25 * 60_000,
      lastMs: now,
    },
    costBreakdown: [
      { provider: "anthropic", model: "claude-opus-5-5", cost: 1.42 },
      { provider: "deepseek", model: "deepseek-flash", cost: 0.03 },
    ],
    activeToolCount: 7,
    textVerbosity: "low",
    copilotQuota: {
      unlimited: false,
      usedPercent: 7.1,
      percentRemaining: 92.9,
      used: 999,
      remaining: 12_085,
      entitlement: 13_000,
      overage: 0,
      tokenBased: true,
      resetsAt: now + 17 * 86_400_000,
    },
  };
}

/**
 * Sample data for the config UI, with git and runtime data for `cwd`.
 * Git runs one time here. It reads all git values, because the user can add any git widget later.
 */
export async function previewData({ cwd = process.cwd(), env = process.env, now = Date.now() } = {}) {
  const data = { ...buildData(sampleInput(cwd, now), env, now), ...sampleSessionData(now) };
  const git = (async () => {
    const dir = cacheDir(env);
    const needed = Object.keys(GIT_COMMANDS);
    const onTimeout = () => refreshInBackground(dir, data.cwd, needed, now);
    return getGitInfo(data.cwd, needed, { cacheDir: dir, now, onTimeout });
  })().catch(() => ({ ...EMPTY_GIT, hidden: true }));
  const [gitInfo, runtime] = await Promise.all([git, detectRuntime(data.cwd)]);
  data.git = gitInfo;
  data.runtime = runtime;
  return data;
}

/** The preview lines for a config. The colors follow the config, or none with NO_COLOR. */
export function previewLines(config, data, { width, env = process.env } = {}) {
  const colorLevel = env.NO_COLOR ? "none" : config.terminal.colorLevel;
  return renderLines(config, data, { width, colorLevel });
}
