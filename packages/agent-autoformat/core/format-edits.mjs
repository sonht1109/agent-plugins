// Format the files that an agent edited, one time, when the agent finishes.
//
// Modes:
//   record  After an edit. Save the file path in the list of this agent.
//   flush   The agent or the session ends. Format the files in the list.
//   commit  Before a shell command. The same as flush, but only for a git commit.
//
// A file is formatted only if its repo has a prettier config and its own prettier,
// and the file is new or its version in HEAD was already clean. Prettier runs in
// this process, so that it loads one time for all files. This changes the current folder.
//
// A format problem must not block the agent. The hook scripts always exit 0.
import * as fs from "node:fs";
import path from "node:path";
import { Writable } from "node:stream";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { editedFiles, isCommitCommand, isEditTool } from "./payload.mjs";
import { listDir } from "./paths.mjs";

const LIST_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const CONFIG_NAME = /^(\.prettierrc(\..+)?|prettier\.config\..+)$/;
// The old version has a syntax error, or prettier does not know the file type.
const CANNOT_FORMAT = /SyntaxError|No parser could be inferred/;
const UNKNOWN_TYPE = /No parser could be inferred/;

const require = createRequire(import.meta.url);

export const safeId = (id) => String(id ?? "").replace(/[^\w-]/g, "_");

function git(cwd, args) {
  return spawnSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

function listName(event) {
  return (
    safeId(event.session_id) + "." + safeId(event.agent_id || "main") + ".list"
  );
}

/** True when the list file belongs to this event. */
export function isMine(name, event) {
  if (!name.endsWith(".list")) return false;
  const kind = String(event.hook_event_name ?? "").toLowerCase();
  if (kind.endsWith("subagentstop"))
    return (
      Boolean(event.agent_id) &&
      name.endsWith("." + safeId(event.agent_id) + ".list")
    );
  if (kind.endsWith("sessionend"))
    return name.startsWith(safeId(event.session_id) + ".");
  return name === listName(event);
}

/** Adds the edited file paths of this event to the list of this agent. */
export function record(event) {
  if (!isEditTool(event.tool_name)) return;
  const files = editedFiles(event.tool_input);
  if (!files.length) return;
  const dir = listDir();
  fs.mkdirSync(dir, { recursive: true });
  const lines = files
    .map((file) => path.resolve(event.cwd || ".", file) + "\n")
    .join("");
  fs.appendFileSync(path.join(dir, listName(event)), lines);
}

/** Takes the list files of this event and removes them. Also removes old lists. */
export function takeFiles(event) {
  const dir = listDir();
  if (!fs.existsSync(dir)) return [];
  const files = new Set();
  for (const name of fs.readdirSync(dir)) {
    const list = path.join(dir, name);
    try {
      if (isMine(name, event)) {
        // Rename before the read, so that two hooks never use the same list.
        const taken = list + "." + process.pid;
        fs.renameSync(list, taken);
        for (const file of fs.readFileSync(taken, "utf8").split("\n"))
          if (file) files.add(file);
        fs.unlinkSync(taken);
      } else if (Date.now() - fs.statSync(list).mtimeMs > LIST_MAX_AGE_MS) {
        fs.unlinkSync(list);
      }
    } catch {
      // Another hook took this list.
    }
  }
  return [...files];
}

// Look from the folder up to the repo root. Return the first result.
function findUp(dir, root, find) {
  for (let current = dir; ; current = path.dirname(current)) {
    const found = find(current);
    if (found) return found;
    if (current === root || current === path.dirname(current)) return null;
  }
}

function hasConfig(dir) {
  if (fs.readdirSync(dir).some((name) => CONFIG_NAME.test(name))) return true;
  try {
    return Boolean(
      JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"))
        .prettier,
    );
  } catch {
    return false;
  }
}

function prettierHome(dir) {
  const home = path.join(dir, "node_modules", "prettier");
  return fs.existsSync(path.join(home, "package.json")) ? home : null;
}

/** Resolves the repo, config, and prettier of a file. Empty when it must not be formatted. */
export function findTarget(name) {
  if (!fs.existsSync(name)) return null;
  const file = fs.realpathSync(name);
  if (!fs.statSync(file).isFile()) return null;
  const dir = path.dirname(file);
  const top = git(dir, ["rev-parse", "--show-toplevel"]);
  if (top.status !== 0) return null;
  const root = fs.realpathSync(top.stdout.trim());
  if (git(root, ["check-ignore", "-q", "--", file]).status === 0) return null;
  if (!findUp(dir, root, hasConfig)) return null;
  return { file, root, home: findUp(dir, root, prettierHome) };
}

// Do the same as the CLI: obey the ignore files in the repo root.
async function isIgnored(prettier, { file, root }) {
  const prettierIgnore = path.join(root, ".prettierignore");
  // The CLI reads .gitignore from version 3. Version 2 accepts only one path.
  const ignorePath =
    parseInt(prettier.version, 10) < 3
      ? prettierIgnore
      : [path.join(root, ".gitignore"), prettierIgnore];
  return (
    await prettier.getFileInfo(file, { ignorePath, resolveConfig: false })
  ).ignored;
}

// Prettier is the only formatter for now. Keep the calls in one place so that
// another formatter can be added here later.
async function format({ file, root, home }, isCommit) {
  if (!home) throw new Error("prettier is not installed in " + root);
  const prettier = require(home);
  if (await isIgnored(prettier, { file, root })) return;
  const config = await prettier.resolveConfig(file, { editorconfig: true });
  const run = (text) => prettier.format(text, { ...config, filepath: file });

  const head = git(root, [
    "show",
    "HEAD:" + path.relative(root, file).split(path.sep).join("/"),
  ]);
  if (head.status === 0) {
    try {
      if ((await run(head.stdout)) !== head.stdout) return;
    } catch (error) {
      if (CANNOT_FORMAT.test(String(error))) return;
      throw error;
    }
  }

  const text = fs.readFileSync(file, "utf8");
  let result;
  try {
    result = await run(text);
  } catch (error) {
    if (UNKNOWN_TYPE.test(String(error))) return;
    throw error;
  }
  if (result === text) return;

  // Stage the file again only if all its changes were staged before.
  const wasStaged =
    isCommit &&
    git(root, ["diff", "--cached", "--quiet", "--", file]).status === 1 &&
    git(root, ["diff", "--quiet", "--", file]).status === 0;
  fs.writeFileSync(file, result);
  if (wasStaged) git(root, ["add", "--", file]);
}

// Return the problems. One bad file does not stop the others.
async function formatAll(targets, isCommit) {
  const problems = [];
  // Prettier and its plugins can print, but the hook must print only its own JSON.
  const realConsole = globalThis.console;
  globalThis.console = new realConsole.Console(
    new Writable({ write: (chunk, encoding, done) => done() }),
  );
  let folder;
  try {
    for (const target of targets) {
      try {
        // Plugins can resolve from the current folder.
        if (folder !== target.root) process.chdir(target.root);
        folder = target.root;
        await format(target, isCommit);
      } catch (error) {
        problems.push({
          name: path.basename(target.file),
          text: String(error).trim().split("\n")[0],
        });
      }
    }
  } finally {
    globalThis.console = realConsole;
  }
  return problems;
}

/** Formats the recorded files. Returns one short message for problems, or "". */
export async function flush(event, isCommit) {
  // Two paths can point to the same file.
  const targets = new Map();
  for (const name of takeFiles(event)) {
    const target = findTarget(name);
    if (target) targets.set(target.file, target);
  }

  const problems = await formatAll(targets.values(), isCommit);
  if (!problems.length) return "";
  const names = problems
    .slice(0, 5)
    .map(({ name }) => name)
    .join(", ");
  return (
    "Format hook: " +
    problems.length +
    " file(s) not formatted (" +
    names +
    "). " +
    problems[0].text.slice(0, 200)
  );
}

/** Runs one hook mode. Returns one short message for problems, or "". */
export async function handle(mode, event) {
  if (mode === "record") {
    record(event);
    return "";
  }
  if (mode === "flush") return flush(event, false);
  if (mode === "commit" && isCommitCommand(event.command))
    return flush(event, true);
  return "";
}
