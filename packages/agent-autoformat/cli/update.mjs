// agent-autoformat update: update the global package, then the copy of each tool.
// A failure in one step does not stop the other steps.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  copilotHooksFile,
  copilotLauncherDir,
  PACKAGE_NAME,
  packageRoot,
  piSettingsFile,
} from "../core/paths.mjs";
import {
  AGY_HOOK_NAME,
  agyHookRoot,
  CLAUDE_PLUGIN,
  claudePlugin,
  install,
  isNpxPath,
  isOurPlugin,
  lastLines,
  MARKETPLACE,
  onPath,
  piPackageSource,
  pluginName,
  readAgyHooks,
  readCodexHooks,
  readOpencodeConfig,
  run,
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
    return {
      nums: core.split(".").map((n) => Number.parseInt(n, 10) || 0),
      pre: dash < 0 ? "" : text.slice(dash + 1),
    };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) {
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
    const { version } = JSON.parse(
      fs.readFileSync(path.join(dir, "package.json"), "utf8"),
    );
    return typeof version === "string" ? version : "";
  } catch {
    return "";
  }
}

const isOlder = (version, than) =>
  Boolean(version && than && compareVersions(version, than) < 0);

// A spec with an exact version does not move to a new version.
const pinnedVersion = (spec) => {
  const m = /@(\d+\.\d+\.\d+(?:-[\w.]+)?)$/.exec(
    spec.slice(PACKAGE_NAME.length),
  );
  return m ? m[1] : "";
};

// ---------------------------------------------------------------------------
// The copy of each tool
// ---------------------------------------------------------------------------

/** The package folder that the Copilot launcher runs, or "". */
export function copilotPackageRoot() {
  try {
    return fs
      .readFileSync(path.join(copilotLauncherDir(), "package-root"), "utf8")
      .trim();
  } catch {
    return "";
  }
}

/** The package folder that the agy hooks run, or "". */
export function agyPackageRoot() {
  const { config } = readAgyHooks();
  return agyHookRoot(config?.[AGY_HOOK_NAME]?.Stop?.[0]?.command);
}

/** Our plugin spec in the OpenCode config, for example "@sonht1109/agent-autoformat", or "". */
export function opencodeSpec(config) {
  for (const key of ["plugins", "plugin"]) {
    const entry = Array.isArray(config?.[key])
      ? config[key].find(isOurPlugin)
      : undefined;
    if (entry) return pluginName(entry);
  }
  return "";
}

// OpenCode installs each npm plugin in <cache>/npm/<spec>. A bare name is kept as "<name>@latest".
// Each install is a numbered folder. The highest number that was not rejected is in use.
function opencodeSpecDir(spec) {
  const xdg = process.env.XDG_CACHE_HOME;
  const cache =
    xdg && path.isAbsolute(xdg) ? xdg : path.join(os.homedir(), ".cache");
  return path.join(
    cache,
    "opencode",
    "npm",
    spec === PACKAGE_NAME ? `${spec}@latest` : spec,
  );
}

/** The package folder that OpenCode loads for this spec, or "" when OpenCode did not install it yet. */
export function opencodePackageRoot(spec) {
  const dir = opencodeSpecDir(spec);
  let entries;
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return "";
  }
  const newest = entries
    .filter((e) => /^\d+$/.test(e) && !entries.includes(`${e}.rejected`))
    .sort((a, b) => Number(a) - Number(b))
    .at(-1);
  return newest ? packagePath(path.join(dir, newest, "node_modules")) : "";
}

/** The folder where Pi installs an npm package source. */
export function piPackageRoot() {
  return packagePath(
    path.join(path.dirname(piSettingsFile()), "npm", "node_modules"),
  );
}

// ---------------------------------------------------------------------------
// Update steps
// ---------------------------------------------------------------------------

function versionChange(tool, before, after, restart) {
  if (!after) return result(tool, "ok", `updated. Restart ${restart}`);
  if (before === after) return result(tool, "ok", `already ${after}`);
  return result(
    tool,
    "ok",
    `updated ${before || "?"} -> ${after}. Restart ${restart}`,
  );
}

// The source of the tool can be behind npm for some minutes after a release.
function behindNote(r, version, target) {
  if (r.status === "ok" && isOlder(version, target))
    r.message += `. It is older than agent-autoformat ${target}: the tool source has no newer version yet. Try again later`;
  return r;
}

function updateClaude(target) {
  if (!onPath("claude"))
    return result("claude", "skipped", "claude CLI not found");
  const before = claudePlugin();
  if (!before)
    return result("claude", "skipped", `${CLAUDE_PLUGIN} is not installed`);
  let r = run("claude", ["plugin", "marketplace", "update", MARKETPLACE]);
  if (r.status !== 0)
    return result(
      "claude",
      "failed",
      `marketplace update failed: ${lastLines(r)}`,
    );
  r = run("claude", ["plugin", "update", CLAUDE_PLUGIN, "--scope", "user"]);
  if (r.status !== 0)
    return result("claude", "failed", `plugin update failed: ${lastLines(r)}`);
  const after = claudePlugin()?.version ?? "";
  return behindNote(
    versionChange("claude", before.version ?? "", after, "Claude Code"),
    after,
    target,
  );
}

// Copilot, agy, and Codex run the hooks from a package folder. Install again to refresh the hook files.
// Do this only when the hooks use this package, or a package that is gone.
async function refreshHooks(tool, installed, hookRoot) {
  if (!installed) return result(tool, "skipped", "not installed");
  const root = packageRoot();
  const hookVersion = readVersion(hookRoot);
  if (hookRoot !== root && hookVersion) {
    return result(
      tool,
      "skipped",
      `the hooks use ${hookRoot} (${hookVersion}). Run "agent-autoformat install ${tool}" to use ${root}`,
    );
  }
  const r = await install(tool);
  if (r.status !== "ok") return r;
  return result(tool, "ok", `the hooks use ${root} (${readVersion(root)})`);
}

function updateCopilot() {
  return refreshHooks(
    "copilot",
    fs.existsSync(copilotHooksFile()),
    copilotPackageRoot(),
  );
}

function updateAgy() {
  const { file, config, error } = readAgyHooks();
  if (error) return result("agy", "skipped", `cannot check ${file}: ${error}`);
  const entry = config?.[AGY_HOOK_NAME];
  if (entry?.enabled === false)
    return result(
      "agy",
      "skipped",
      `the "${AGY_HOOK_NAME}" hook is disabled. Not changed`,
    );
  return refreshHooks("agy", Boolean(entry), agyPackageRoot());
}

function updateOpencode(target) {
  const { file, config, error } = readOpencodeConfig();
  if (error)
    return result("opencode", "skipped", `cannot check ${file}: ${error}`);
  const spec = opencodeSpec(config);
  if (!spec) return result("opencode", "skipped", "not installed");
  const pinned = pinnedVersion(spec);
  if (pinned) {
    return result(
      "opencode",
      "skipped",
      `${file} pins version ${pinned}. Change "${spec}" to "${PACKAGE_NAME}" to get new versions`,
    );
  }
  const before = readVersion(opencodePackageRoot(spec));
  if (!before)
    return result(
      "opencode",
      "ok",
      "OpenCode installs the package when it starts",
    );
  if (!isOlder(before, target))
    return result("opencode", "ok", `already ${before}`);

  if (onPath("opencode")) {
    const r = run("opencode", ["plugin", "update", spec]);
    const after = readVersion(opencodePackageRoot(spec));
    if (r.status === 0 && !isOlder(after, target))
      return versionChange("opencode", before, after, "OpenCode");
  }
  // "opencode plugin update" works only for a plugin that loads. As a fallback, remove only the
  // cache of this package. OpenCode installs the latest version again when it starts.
  const dir = opencodeSpecDir(spec);
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (err) {
    return result(
      "opencode",
      "failed",
      `${err.code ?? "ERROR"}: cannot remove ${dir}`,
    );
  }
  return result(
    "opencode",
    "ok",
    `removed the cached ${before} in ${dir}. OpenCode installs the latest version when it starts. Restart OpenCode`,
  );
}

function updatePi(target) {
  if (!onPath("pi")) return result("pi", "skipped", "pi CLI not found");
  const source = piPackageSource();
  if (!source) return result("pi", "skipped", "not installed");
  const pinned = pinnedVersion(source.slice("npm:".length));
  if (pinned)
    return result(
      "pi",
      "skipped",
      `${source} pins version ${pinned}. Not changed`,
    );
  const before = readVersion(piPackageRoot());
  const r = run("pi", ["update", "--extension", source]);
  if (r.status !== 0)
    return result("pi", "failed", `pi update failed: ${lastLines(r)}`);
  const after = readVersion(piPackageRoot());
  return behindNote(versionChange("pi", before, after, "pi"), after, target);
}

function updateCodex() {
  const { file, root, error } = readCodexHooks();
  if (error)
    return result("codex", "skipped", `cannot check ${file}: ${error}`);
  return refreshHooks("codex", Boolean(root), root);
}

const STEPS = {
  codex: updateCodex,
  claude: updateClaude,
  copilot: updateCopilot,
  agy: updateAgy,
  opencode: updateOpencode,
  pi: updatePi,
};

/** Runs "npm i -g <package>@latest". Returns the result and the global package folder. */
function updateGlobal() {
  if (!onPath("npm"))
    return {
      r: result(
        "npm",
        "failed",
        "npm not found. The global package is not updated",
      ),
    };
  const root = () => {
    const r = run("npm", ["root", "-g"]);
    return r.status === 0 && r.stdout.trim()
      ? packagePath(r.stdout.trim())
      : "";
  };
  const before = readVersion(root());
  const r = run("npm", ["i", "-g", `${PACKAGE_NAME}@latest`]);
  if (r.status !== 0) {
    return {
      r: result(
        "npm",
        "failed",
        `npm i -g ${PACKAGE_NAME}@latest failed: ${lastLines(r)}`,
      ),
    };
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
  if (dir && dir !== packageRoot())
    message += `. This CLI runs from ${packageRoot()}, not from ${dir}`;
  return { r: result("npm", "ok", message), dir, after };
}

/**
 * Updates the global package, then the copy of each tool. Calls `onResult` for each step.
 * @returns {Promise<number>} the exit code: 1 when a step failed.
 */
export async function runUpdate(
  target,
  { skipGlobal = false, onResult = () => {} } = {},
) {
  const root = packageRoot();
  if (isNpxPath(root)) {
    onResult(
      result(
        "npm",
        "failed",
        `the CLI runs from an npx cache (${root}). Run "npm i -g ${PACKAGE_NAME}" first, then "agent-autoformat update"`,
      ),
    );
    return 1;
  }
  let failed = false;
  const running = readVersion(root);
  if (!skipGlobal) {
    const { r, dir, after } = updateGlobal();
    onResult(r);
    failed = r.status === "failed";
    // npm replaced the files of this CLI. Run the new CLI for the tool steps.
    if (dir === root && after && after !== running) {
      const bin = path.join(root, "bin", "agent-autoformat.mjs");
      const child = spawnSync(
        process.execPath,
        [bin, "update", target, "--skip-global"],
        { stdio: "inherit" },
      );
      if (!child.error && child.status !== null)
        return failed ? 1 : child.status;
      // The new CLI did not start. Continue with this one.
    }
  }
  const version = readVersion(root);
  for (const tool of target === "all" ? TOOLS : [target]) {
    let r;
    try {
      r = await STEPS[tool](version);
    } catch (err) {
      r = result(tool, "failed", err?.message ?? String(err));
    }
    onResult(r);
    if (r.status === "failed") failed = true;
  }
  return failed ? 1 : 0;
}
