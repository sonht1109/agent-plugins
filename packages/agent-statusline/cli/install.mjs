// agent-statusline install|uninstall: add or remove the statusline in each agent tool.
// Each tool is set up on its own. A failure in one tool does not stop the others.
// Each run gives the same result when you run it again.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import {
  agySettingsFile,
  backupFile,
  claudeSettingsFile,
  configFile,
  copilotSettingsFile,
  opencodeCliFile,
  PACKAGE_NAME,
  packageRoot,
  piSettingsFile,
  renderScript,
} from "../core/paths.mjs";
import { changeCodex } from "./codex.mjs";
import { errorText, isRecord, readJson, writeJson } from "./files.mjs";
import { init } from "./init.mjs";

export const TOOLS = ["claude", "agy", "copilot", "pi", "opencode", "codex"];

const PI_NPM_SOURCE = `npm:${PACKAGE_NAME}`;
const PI_FOOTER_SOURCE = "npm:pi-footer";

const result = (tool, status, message) => ({ tool, status, message });

/** The render command. `tool` is added as an argument for tools other than Claude Code. */
export function statusLineCommand(script = renderScript(), tool = "claude") {
  const arg = tool === "claude" ? "" : ` ${tool}`;
  return `node "${script.replace(/["\\$`]/g, "\\$&")}"${arg}`;
}

/** True when a statusLine command runs the render script of this package. */
export function isOurCommand(command) {
  return typeof command === "string" && /agent-statusline[\\/]+bin[\\/]+render\.mjs/.test(command);
}

/** The script path in our statusLine command, or null. */
export function scriptPath(command) {
  if (!isOurCommand(command)) return null;
  return /"([^"]*render\.mjs)"/.exec(command)?.[1] ?? command.replace(/^node\s+/, "").trim();
}

const isOurs = (entry) => isRecord(entry) && isOurCommand(entry.command);

export const isNpxPath = (dir) => dir.split(path.sep).includes("_npx");

function npxError(tool) {
  const root = packageRoot();
  if (!isNpxPath(root)) return null;
  return result(
    tool,
    "failed",
    `the package runs from an npx cache (${root}), which can be removed at any time. ` +
      `Run "npm i -g ${PACKAGE_NAME}" first, then "agent-statusline install ${tool}"`,
  );
}

/** True when an executable file with this name is in a PATH folder. */
export function onPath(cmd, env = process.env) {
  for (const dir of (env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    try {
      fs.accessSync(path.join(dir, cmd), fs.constants.X_OK);
      return true;
    } catch {
      // Not in this folder.
    }
  }
  return false;
}

export function lastLines(r) {
  const text = `${r.stderr ?? ""}\n${r.stdout ?? ""}`.trim();
  const tail = text.split("\n").slice(-3).join(" ").trim();
  return tail || r.error?.message || `exit ${r.status}`;
}

function readObject(file) {
  const read = readJson(file);
  if (read.error) return { error: read.error };
  const value = read.value ?? {};
  if (!isRecord(value)) return { error: `${file} is not a JSON object` };
  return { value };
}

// Create the config file when there is none, so the user can edit it.
function configNote(env) {
  if (fs.existsSync(configFile(env))) return "";
  const made = init({ env });
  return made.status === "failed"
    ? `. Warning: no config file (${made.message}). The default preset is used`
    : `. Created ${made.file}`;
}

// ---------------------------------------------------------------------------
// Claude Code, agy, and GitHub Copilot CLI: a statusLine command in a settings file
// ---------------------------------------------------------------------------

// `cli` is the command that must be on PATH (or the settings file must exist). Claude Code can run
// without the claude CLI on PATH, for example in an IDE, so it has none.
export const SETTINGS_TOOLS = {
  claude: { file: (env) => claudeSettingsFile(env) },
  agy: { file: (env) => agySettingsFile(env), cli: "agy" },
  copilot: { file: (env) => copilotSettingsFile(env), cli: "copilot" },
};

function installSettings(tool, { force, env }) {
  const { file: fileOf, cli } = SETTINGS_TOOLS[tool];
  const file = fileOf(env);
  if (cli && !onPath(cli, env) && !fs.existsSync(file)) return result(tool, "skipped", `${cli} CLI not found`);
  const npx = npxError(tool);
  if (npx) return npx;

  const command = statusLineCommand(renderScript(), tool);
  const { value: settings, error } = readObject(file);
  if (error) {
    const entry = JSON.stringify({ statusLine: { type: "command", command, padding: 0 } });
    return result(tool, "failed", `${error}. Nothing changed. Add this entry yourself: ${entry}`);
  }

  const current = settings.statusLine;
  if (current !== undefined && !isOurs(current)) {
    if (!force) {
      return result(
        tool,
        "failed",
        `statusLine is already set: ${JSON.stringify(current)}. ` +
          `Run again with --force to replace it. The old value is saved, and "uninstall ${tool}" puts it back`,
      );
    }
    try {
      writeJson(backupFile(env, tool), { statusLine: current, savedAt: new Date().toISOString() });
    } catch (err) {
      return result(tool, "failed", `cannot save the old statusLine. Nothing changed. ${errorText(err)}`);
    }
  }

  // Keep the user's own fields, such as refreshInterval, when the entry is already ours.
  const next = isOurs(current) ? { ...current, type: "command", command } : { type: "command", command, padding: 0 };
  const unchanged = JSON.stringify(next) === JSON.stringify(current);
  if (!unchanged) {
    settings.statusLine = next;
    try {
      writeJson(file, settings);
    } catch (err) {
      return result(tool, "failed", errorText(err));
    }
  }
  const done = unchanged ? "statusLine is already set in" : "wrote statusLine to";
  return result(tool, "ok", `${done} ${file}${configNote(env)}`);
}

function uninstallSettings(tool, { env }) {
  const file = SETTINGS_TOOLS[tool].file(env);
  const { value: settings, error } = readObject(file);
  if (error) return result(tool, "failed", `${error}. Nothing changed`);

  const current = settings.statusLine;
  const bfile = backupFile(env, tool);
  const backup = readJson(bfile);

  if (current !== undefined && !isOurs(current)) {
    const kept = backup.missing ? "" : `. The backup stays at ${bfile}`;
    return result(tool, "ok", `statusLine is not from agent-statusline. Not changed${kept}`);
  }

  let message;
  if (backup.missing) {
    if (current === undefined) return result(tool, "ok", "not installed");
    delete settings.statusLine;
    message = `removed statusLine from ${file}`;
  } else if (backup.error || !isRecord(backup.value)) {
    delete settings.statusLine;
    message = `removed statusLine from ${file}. The backup is not valid, so it was not restored. It stays at ${bfile}`;
  } else {
    if (backup.value.statusLine === undefined) delete settings.statusLine;
    else settings.statusLine = backup.value.statusLine;
    message = `restored the old statusLine in ${file}`;
  }

  if (current !== undefined || settings.statusLine !== undefined) {
    try {
      writeJson(file, settings);
    } catch (err) {
      return result(tool, "failed", errorText(err));
    }
  }
  if (message.startsWith("restored")) fs.rmSync(bfile, { force: true });
  return result(tool, "ok", message);
}

// ---------------------------------------------------------------------------
// pi: a pi package that points to this package folder
// ---------------------------------------------------------------------------

const sourceOf = (entry) => (typeof entry === "string" ? entry : isRecord(entry) ? entry.source : undefined);

/** The pi package sources: ours (the folder or the npm package) and pi-footer. */
export function piPackages(env = process.env, root = packageRoot()) {
  const file = piSettingsFile(env);
  const read = readObject(file);
  if (read.error) return { ours: [], piFooter: false, error: read.error };
  const sources = (Array.isArray(read.value.packages) ? read.value.packages : []).map(sourceOf);
  const base = path.dirname(file);
  const ours = sources.filter((source) => {
    if (typeof source !== "string") return false;
    if (source === PI_NPM_SOURCE || source.startsWith(`${PI_NPM_SOURCE}@`)) return true;
    if (source.startsWith("npm:") || source.startsWith("git:") || /^[a-z]+:\/\//i.test(source)) return false;
    const resolved = path.resolve(base, source.replace(/^~(?=$|[\\/])/, process.env.HOME ?? ""));
    return resolved === root;
  });
  const piFooter = sources.some((s) => s === PI_FOOTER_SOURCE || String(s ?? "").startsWith(`${PI_FOOTER_SOURCE}@`));
  return { ours, piFooter };
}

const PI_FOOTER_NOTE =
  '. Warning: pi-footer is also installed. Both replace the pi footer. Remove one, for example "pi remove npm:pi-footer"';

export function runPi(args, env) {
  return spawnSync("pi", args, { encoding: "utf8", env, timeout: 300_000 });
}

function installPi({ env }) {
  if (!onPath("pi", env)) return result("pi", "skipped", "pi CLI not found");
  const npx = npxError("pi");
  if (npx) return npx;
  const root = packageRoot();
  const { ours, piFooter, error } = piPackages(env, root);
  if (error) return result("pi", "failed", `${error}. Nothing changed`);
  const note = `${piFooter ? PI_FOOTER_NOTE : ""}${configNote(env)}`;
  if (ours.length) return result("pi", "ok", `already installed (${ours.join(", ")})${note}`);
  const r = runPi(["install", root], env);
  if (r.status !== 0) return result("pi", "failed", `pi install failed: ${lastLines(r)}`);
  return result("pi", "ok", `installed ${root} as a pi package. Restart pi${note}`);
}

function uninstallPi({ env }) {
  if (!onPath("pi", env)) return result("pi", "skipped", "pi CLI not found");
  const { ours, error } = piPackages(env);
  if (error) return result("pi", "failed", `${error}. Nothing changed`);
  if (!ours.length) return result("pi", "ok", "not installed");
  // pi keeps a local path relative to its settings folder, but "pi remove" reads it from the current folder.
  const root = packageRoot();
  for (const source of new Set(ours.map((s) => (s.startsWith("npm:") ? s : root)))) {
    const r = runPi(["remove", source], env);
    if (r.status !== 0) return result("pi", "failed", `pi remove failed: ${lastLines(r)}`);
  }
  return result("pi", "ok", `removed ${ours.join(", ")}`);
}

// ---------------------------------------------------------------------------
// OpenCode: a TUI plugin in cli.json that points to this package folder
// ---------------------------------------------------------------------------

export const packageOf = (entry) => (typeof entry === "string" ? entry : isRecord(entry) ? entry.package : undefined);

export const isOurPlugin = (entry, root) => {
  const spec = packageOf(entry);
  if (typeof spec !== "string") return false;
  return spec === root || spec === PACKAGE_NAME || spec.startsWith(`${PACKAGE_NAME}@`);
};

/** `{ installed }` or `{ error }` for the OpenCode cli.json. */
export function opencodePluginInstalled(env = process.env, root = packageRoot()) {
  const { value: cli, error } = readObject(opencodeCliFile(env));
  if (error) return { installed: false, error };
  return { installed: Array.isArray(cli.plugins) && cli.plugins.some((p) => isOurPlugin(p, root)) };
}

function installOpencode({ env }) {
  if (!onPath("opencode", env)) return result("opencode", "skipped", "opencode CLI not found");
  const npx = npxError("opencode");
  if (npx) return npx;
  const root = packageRoot();
  const file = opencodeCliFile(env);
  const { value: cli, error } = readObject(file);
  if (error) {
    return result("opencode", "failed", `${error}. Nothing changed. Add "${root}" to "plugins" in ${file} yourself`);
  }
  if (cli.plugins !== undefined && !Array.isArray(cli.plugins)) {
    return result("opencode", "failed", `"plugins" in ${file} is not a list. Nothing changed`);
  }
  const plugins = cli.plugins ?? [];
  const note = configNote(env);
  if (plugins.some((p) => isOurPlugin(p, root))) {
    return result("opencode", "ok", `the plugin is already in ${file}${note}`);
  }
  cli.plugins = [...plugins, root];
  try {
    writeJson(file, cli);
  } catch (err) {
    return result("opencode", "failed", errorText(err));
  }
  return result("opencode", "ok", `added ${root} to "plugins" in ${file}. Restart OpenCode${note}`);
}

function uninstallOpencode({ env }) {
  const root = packageRoot();
  const file = opencodeCliFile(env);
  const { value: cli, error } = readObject(file);
  if (error) return result("opencode", "failed", `${error}. Nothing changed`);
  if (!Array.isArray(cli.plugins) || !cli.plugins.some((p) => isOurPlugin(p, root))) {
    return result("opencode", "ok", "not installed");
  }
  cli.plugins = cli.plugins.filter((p) => !isOurPlugin(p, root));
  try {
    writeJson(file, cli);
  } catch (err) {
    return result("opencode", "failed", errorText(err));
  }
  return result("opencode", "ok", `removed the plugin from ${file}`);
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

const ACTIONS = {
  codex: {
    install: ({ env }) => {
      const r = npxError("codex") ?? changeCodex("install", env);
      if (r.status === "ok") r.message += configNote(env);
      return r;
    },
    uninstall: ({ env }) => changeCodex("uninstall", env),
  },
  claude: { install: (o) => installSettings("claude", o), uninstall: (o) => uninstallSettings("claude", o) },
  agy: { install: (o) => installSettings("agy", o), uninstall: (o) => uninstallSettings("agy", o) },
  copilot: { install: (o) => installSettings("copilot", o), uninstall: (o) => uninstallSettings("copilot", o) },
  pi: { install: installPi, uninstall: uninstallPi },
  opencode: { install: installOpencode, uninstall: uninstallOpencode },
};

export function runAction(action, target, { force = false, env = process.env } = {}) {
  const tools = target === "all" ? TOOLS : [target];
  return tools.map((tool) => {
    try {
      return ACTIONS[tool][action]({ force, env });
    } catch (err) {
      return result(tool, "failed", err.message);
    }
  });
}
