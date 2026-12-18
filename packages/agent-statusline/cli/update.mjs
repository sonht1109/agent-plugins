// agent-statusline update: update the global package, then the copy of each tool.
// A failure in one step does not stop the other steps.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { opencodeCliFile, PACKAGE_NAME, packageRoot, piSettingsFile } from "../core/paths.mjs";
import { changeCodex } from "./codex.mjs";
import { isRecord, readJson } from "./files.mjs";
import {
  isNpxPath,
  isOurCommand,
  isOurPlugin,
  lastLines,
  onPath,
  packageOf,
  piPackages,
  runAction,
  runPi,
  scriptPath,
  SETTINGS_TOOLS,
  TOOLS,
} from "./install.mjs";

const result = (tool, status, message) => ({ tool, status, message });
const packagePath = (dir) => path.join(dir, ...PACKAGE_NAME.split("/"));

/** Compares two versions such as "1.2.3" or "1.2.3-rc.1". Returns -1, 0, or 1. */
export function compareVersions(a, b) {
  const parse = (v) => {
    const text = String(v);
    const dash = text.indexOf("-");
    const core = dash < 0 ? text : text.slice(0, dash);
    return { nums: core.split(".").map((n) => Number.parseInt(n, 10) || 0), pre: dash < 0 ? "" : text.slice(dash + 1) };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i += 1) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d) return Math.sign(d);
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

/** The version in the package.json of a folder, or "" when it cannot be read. */
export function readVersion(dir) {
  if (!dir) return "";
  try {
    const { version } = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    return typeof version === "string" ? version : "";
  } catch {
    return "";
  }
}

export const isOlder = (version, than) => Boolean(version && than && compareVersions(version, than) < 0);

// ---------------------------------------------------------------------------
// The copy of each tool
// ---------------------------------------------------------------------------

/** The package folder that the claude, agy, or copilot statusLine runs, or "" when it is not ours. */
export function settingsRoot(tool, env = process.env) {
  const { value } = readJson(SETTINGS_TOOLS[tool].file(env));
  const script = scriptPath(isRecord(value) ? value.statusLine?.command : undefined);
  // The script is <root>/bin/render.mjs.
  return script ? path.dirname(path.dirname(script)) : "";
}

/** The folder where pi installs an npm package source. */
export function piNpmRoot(env = process.env) {
  return packagePath(path.join(path.dirname(piSettingsFile(env)), "npm", "node_modules"));
}

/** Our package source in pi: the npm source if there is one, else the package folder. "" when not installed. */
export function piSource(env = process.env) {
  const { ours } = piPackages(env);
  return ours.find((s) => s.startsWith("npm:")) ?? (ours.length ? packageRoot() : "");
}

/** Our plugin in the OpenCode cli.json: the package folder or an npm spec. "" when not installed. */
export function opencodeSpec(env = process.env) {
  const { value } = readJson(opencodeCliFile(env));
  const plugins = isRecord(value) && Array.isArray(value.plugins) ? value.plugins : [];
  const entry = plugins.find((p) => isOurPlugin(p, packageRoot()));
  return entry ? packageOf(entry) : "";
}

// ---------------------------------------------------------------------------
// Update steps
// ---------------------------------------------------------------------------

// Claude Code, agy, and Copilot run the script from its folder for each update. Install again to refresh the
// command. Do this only when it runs this package, or a package that is gone.
function updateSettings(tool, { env }) {
  const current = settingsRoot(tool, env);
  if (!current) return result(tool, "skipped", "not installed");
  const root = packageRoot();
  const version = readVersion(current);
  if (current !== root && version) {
    return result(
      tool,
      "skipped",
      `the statusLine runs ${current} (${version}). Run "agent-statusline install ${tool}" to use ${root}`,
    );
  }
  const [r] = runAction("install", tool, { env });
  if (r.status !== "ok") return r;
  return result(tool, "ok", `the statusLine runs ${root} (${readVersion(root)})`);
}

function updatePi({ env, changed, target }) {
  if (!onPath("pi", env)) return result("pi", "skipped", "pi CLI not found");
  const { error } = piPackages(env);
  if (error) return result("pi", "failed", `${error}. Nothing changed`);
  const source = piSource(env);
  if (!source) return result("pi", "skipped", "not installed");
  if (!source.startsWith("npm:")) {
    const restart = changed ? ". Restart pi" : "";
    return result("pi", "ok", `pi loads ${source} (${readVersion(source)})${restart}`);
  }
  const pinned = /@(\d+\.\d+\.\d+(?:-[\w.]+)?)$/.exec(source.slice(`npm:${PACKAGE_NAME}`.length))?.[1];
  if (pinned) return result("pi", "skipped", `${source} pins version ${pinned}. Not changed`);
  const before = readVersion(piNpmRoot(env));
  const r = runPi(["update", "--extension", source], env);
  if (r.status !== 0) return result("pi", "failed", `pi update failed: ${lastLines(r)}`);
  const after = readVersion(piNpmRoot(env));
  let message = !after
    ? "updated. Restart pi"
    : before === after
      ? `already ${after}`
      : `updated ${before || "?"} -> ${after}. Restart pi`;
  // npm can show a new version some minutes before pi gets it.
  if (isOlder(after, target)) message += `. It is older than agent-statusline ${target}. Try again later`;
  return result("pi", "ok", message);
}

function updateOpencode({ env, changed }) {
  const file = opencodeCliFile(env);
  const { error } = readJson(file);
  if (error) return result("opencode", "failed", `${error}. Nothing changed`);
  const spec = opencodeSpec(env);
  if (!spec) return result("opencode", "skipped", "not installed");
  if (spec !== packageRoot()) {
    return result("opencode", "skipped", `${file} uses the npm package ${spec}. Run "opencode plugin update ${spec}"`);
  }
  const restart = changed ? ". Restart OpenCode" : "";
  return result("opencode", "ok", `OpenCode loads ${spec} (${readVersion(spec)})${restart}`);
}

const STEPS = {
  codex: ({ env }) => changeCodex("update", env),
  claude: (o) => updateSettings("claude", o),
  agy: (o) => updateSettings("agy", o),
  copilot: (o) => updateSettings("copilot", o),
  pi: updatePi,
  opencode: updateOpencode,
};

/** Runs "npm i -g <package>@latest". Returns the result, the global package folder, and the versions. */
function updateGlobal(env) {
  if (!onPath("npm", env)) return { r: result("npm", "failed", "npm not found. The global package is not updated") };
  const run = (args) => spawnSync("npm", args, { encoding: "utf8", env, timeout: 300_000 });
  const root = () => {
    const r = run(["root", "-g"]);
    return r.status === 0 && r.stdout.trim() ? packagePath(r.stdout.trim()) : "";
  };
  const before = readVersion(root());
  const r = run(["i", "-g", `${PACKAGE_NAME}@latest`]);
  if (r.status !== 0) {
    return { r: result("npm", "failed", `npm i -g ${PACKAGE_NAME}@latest failed: ${lastLines(r)}`) };
  }
  const dir = root();
  const after = readVersion(dir);
  let message = !after
    ? `installed ${PACKAGE_NAME}@latest`
    : before === after
      ? `already ${after}`
      : before
        ? `updated ${before} -> ${after}`
        : `installed ${after}`;
  if (dir && dir !== packageRoot()) message += `. This CLI runs from ${packageRoot()}, not from ${dir}`;
  return { r: result("npm", "ok", message), dir, before, after };
}

/**
 * Updates the global package, then the copy of each tool. Calls `onResult` for each step.
 * `changed` tells that the files of this package changed, so pi and OpenCode need a restart.
 * @returns {number} the exit code: 1 when a step failed.
 */
export function runUpdate(
  target,
  { skipGlobal = false, changed = false, env = process.env, onResult = () => {} } = {},
) {
  const root = packageRoot();
  if (isNpxPath(root)) {
    onResult(
      result(
        "npm",
        "failed",
        `the CLI runs from an npx cache (${root}). Run "npm i -g ${PACKAGE_NAME}" first, then "agent-statusline update"`,
      ),
    );
    return 1;
  }
  let failed = false;
  const running = readVersion(root);
  if (!skipGlobal) {
    const { r, dir, before, after } = updateGlobal(env);
    onResult(r);
    failed = r.status === "failed";
    changed = dir === root && Boolean(after) && after !== before;
    // npm replaced the files of this CLI. Run the new CLI for the tool steps.
    if (dir === root && after && after !== running) {
      const bin = path.join(root, "bin", "agent-statusline.mjs");
      const child = spawnSync(process.execPath, [bin, "update", target, "--skip-global", "--changed"], {
        stdio: "inherit",
        env,
      });
      if (!child.error && child.status !== null) return failed ? 1 : child.status;
      // The new CLI did not start. Continue with this one.
    }
  }
  const options = { env, changed, target: readVersion(root) };
  for (const tool of target === "all" ? TOOLS : [target]) {
    let r;
    try {
      r = STEPS[tool](options);
    } catch (err) {
      r = result(tool, "failed", err?.message ?? String(err));
    }
    onResult(r);
    if (r.status === "failed") failed = true;
  }
  return failed ? 1 : 0;
}
