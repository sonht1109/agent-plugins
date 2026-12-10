// agent-statusline install|uninstall: set or remove the statusLine in Claude Code settings.
// Each run gives the same result when you run it again.
import * as fs from "node:fs";
import path from "node:path";
import { backupFile, claudeSettingsFile, configFile, PACKAGE_NAME, packageRoot, renderScript } from "../core/paths.mjs";
import { errorText, isRecord, readJson, writeJson } from "./files.mjs";
import { init } from "./init.mjs";

export const TOOLS = ["claude"];

const result = (tool, status, message) => ({ tool, status, message });

export function statusLineCommand(script = renderScript()) {
  return `node "${script.replace(/["\\$`]/g, "\\$&")}"`;
}

/** True when a statusLine command runs the render script of this package. */
export function isOurCommand(command) {
  return typeof command === "string" && /agent-statusline[\\/]+bin[\\/]+render\.mjs/.test(command);
}

const isOurs = (entry) => isRecord(entry) && isOurCommand(entry.command);

const isNpxPath = (dir) => dir.split(path.sep).includes("_npx");

function readSettings(file) {
  const read = readJson(file);
  if (read.error) return { error: read.error };
  const settings = read.value ?? {};
  if (!isRecord(settings)) return { error: `${file} is not a JSON object` };
  return { settings };
}

function installClaude({ force, env }) {
  const root = packageRoot();
  if (isNpxPath(root)) {
    return result(
      "claude",
      "failed",
      `the package runs from an npx cache (${root}), which can be removed at any time. ` +
        `Run "npm i -g ${PACKAGE_NAME}" first, then "agent-statusline install claude"`,
    );
  }

  const file = claudeSettingsFile(env);
  const command = statusLineCommand();
  const { settings, error } = readSettings(file);
  if (error) {
    const entry = JSON.stringify({ statusLine: { type: "command", command, padding: 0 } });
    return result("claude", "failed", `${error}. Nothing changed. Add this entry yourself: ${entry}`);
  }

  const current = settings.statusLine;
  if (current !== undefined && !isOurs(current)) {
    if (!force) {
      return result(
        "claude",
        "failed",
        `statusLine is already set: ${JSON.stringify(current)}. ` +
          `Run again with --force to replace it. The old value is saved, and "uninstall claude" puts it back`,
      );
    }
    try {
      writeJson(backupFile(env), { statusLine: current, savedAt: new Date().toISOString() });
    } catch (err) {
      return result("claude", "failed", `cannot save the old statusLine. Nothing changed. ${errorText(err)}`);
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
      return result("claude", "failed", errorText(err));
    }
  }

  let note = "";
  if (!fs.existsSync(configFile(env))) {
    const made = init({ env });
    note = made.status === "failed" ? `. Warning: no config file (${made.message}). The default preset is used` : `. Created ${made.file}`;
  }
  return result("claude", "ok", `${unchanged ? "statusLine is already set in" : "wrote statusLine to"} ${file}${note}`);
}

function uninstallClaude({ env }) {
  const file = claudeSettingsFile(env);
  const { settings, error } = readSettings(file);
  if (error) return result("claude", "failed", `${error}. Nothing changed`);

  const current = settings.statusLine;
  const bfile = backupFile(env);
  const backup = readJson(bfile);

  if (current !== undefined && !isOurs(current)) {
    const kept = backup.missing ? "" : `. The backup stays at ${bfile}`;
    return result("claude", "ok", `statusLine is not from agent-statusline. Not changed${kept}`);
  }

  let message;
  if (backup.missing) {
    if (current === undefined) return result("claude", "ok", "not installed");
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
      return result("claude", "failed", errorText(err));
    }
  }
  if (message.startsWith("restored")) fs.rmSync(bfile, { force: true });
  return result("claude", "ok", message);
}

export function runAction(action, target, { force = false, env = process.env } = {}) {
  const tools = target === "all" ? TOOLS : [target];
  return tools.map((tool) => {
    try {
      return action === "install" ? installClaude({ force, env }) : uninstallClaude({ env });
    } catch (err) {
      return result(tool, "failed", err.message);
    }
  });
}
