/**
 * agentignore engine: block agent tool calls on protected files and folders.
 *
 * This engine has no tool-specific output. Adapters (Claude Code, GitHub Copilot,
 * OpenCode, Pi) read the tool call, call evaluate(), and write the decision in their
 * own format.
 *
 * Rules come from `.agentignore` files with gitignore-style syntax. Precedence, low to high:
 *
 *   1. built-in defaults (BUILTIN_LINES) + write-protection of the guard itself
 *   2. <config dir>/.agentignore   global; patterns are relative to $HOME
 *      (<config dir> is ~/.config/agent-guards by default, see core/paths.mjs)
 *   3. .agentignore in each dir from the root down to cwd; relative to that dir
 *
 * Locked rules come last and a "!" line cannot remove them: the package folder
 * (write), the global .agentignore (write), the global secretmask config (read and
 * write), the secretmask state dir (read and write), and the Copilot launcher (write).
 *
 * Line syntax:
 *
 *   secrets/creds.json          pattern (relative to the file's dir; a pattern with "/"
 *   *.pem                       is anchored there, a pattern without "/" matches at any depth)
 *   /etc/shadow                 absolute ("/") and home-relative ("~/")
 *   build/   : write            ops tag: read | write | both (default: both)
 *   !public/key.pem             exception; the last matching line wins
 *   # comment
 *   %recursive=off              directive; turns off the recursive-read check
 *
 * This is a guard, not a sandbox. It does not catch obfuscated access (base64, a path
 * built at runtime, an exotic interpreter).
 */
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pathText, readOperands, shellCommands } from "./shell.mjs";
import {
  AGENTIGNORE_FILE,
  agyHooksFile,
  codexHooksFile,
  copilotHooksFile,
  copilotLauncherDir,
  globalFile,
  packageRoot,
  SECRETMASK_CONFIG_FILE,
  stateDir,
} from "../paths.mjs";

export const READ = 1;
export const WRITE = 2;
export const ALL = READ | WRITE;

export const IGNORE_FILE = AGENTIGNORE_FILE;
/** The value at load time. The engine reads globalFile() again on each call. */
export const DEFAULT_GLOBAL_FILE = globalFile(IGNORE_FILE);

const ENGINE_FILE = fileURLToPath(import.meta.url);

/** Always applied with the lowest precedence. A .agentignore can negate each one. */
export const BUILTIN_LINES = [
  ".env",
  ".env.*",
  "*.env",
  "*.pem",
  "*.key",
  "*.p12",
  "*.pfx",
  "*.jks",
  "*.keystore",
  "*.kdbx",
  "*.ppk",
  "id_rsa*",
  "id_ed25519*",
  "id_ecdsa*",
  "id_dsa*",
  ".npmrc",
  ".netrc",
  ".pypirc",
  ".dockercfg",
  ".htpasswd",
  ".ssh/",
  ".aws/",
  ".gnupg/",
  "!.env.example",
  "!.env.sample",
  "!.env.template",
  "!.env.dist",
  "!*.pub",
];

// ============================================================================
// Pattern compilation
// ============================================================================

/** Convert a glob to a regex source. `*` and `?` do not cross "/". `**` does. */
function globToSource(pattern) {
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        i++;
        if (pattern[i + 1] === "/") {
          i++;
          out += "(?:.*/)?";
        } else {
          out += ".*";
        }
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else if (ch === "[") {
      const end = pattern.indexOf("]", i + 1);
      if (end === -1) {
        out += "\\[";
      } else {
        out += pattern.slice(i, end + 1);
        i = end;
      }
    } else if ("\\^$+?.()|{}".includes(ch)) {
      out += "\\" + ch;
    } else {
      out += ch;
    }
  }
  return out;
}

function parseOps(text) {
  let ops = 0;
  for (const part of text.split(/[,|]/)) {
    const t = part.trim().toLowerCase();
    if (t === "read" || t === "r") ops |= READ;
    else if (t === "write" || t === "w" || t === "edit") ops |= WRITE;
    else if (t === "both" || t === "all" || t === "*") ops |= ALL;
  }
  return ops;
}

function compileRule(line, base, origin) {
  let raw = line.replace(/\s+$/, "");
  if (!raw.trim() || raw.trimStart().startsWith("#")) return null;
  if (raw.trimStart().startsWith("%")) return null;

  let ops = ALL;
  const tagged = /^(.*?)\s+:\s+([A-Za-z,|*]+)$/.exec(raw);
  if (tagged) {
    const parsed = parseOps(tagged[2]);
    // An unknown tag is ignored, so that a typo does not protect the wrong ops.
    if (!parsed) return null;
    raw = tagged[1];
    ops = parsed;
  }

  let negate = false;
  if (raw.trimStart().startsWith("!")) {
    negate = true;
    raw = raw.trimStart().slice(1);
  }

  let dirOnly = false;
  let pattern = raw.trim();
  if (pattern.endsWith("/")) {
    dirOnly = true;
    pattern = pattern.slice(0, -1);
  }

  let ruleBase = base;
  let anchored = false;
  if (pattern.startsWith("/")) {
    anchored = true;
    ruleBase = "/";
    pattern = pattern.slice(1);
  } else if (pattern.startsWith("~/")) {
    anchored = true;
    ruleBase = os.homedir();
    pattern = pattern.slice(2);
  } else if (pattern.includes("/")) {
    anchored = true;
  }
  if (!pattern) return null;

  // A dir-only rule must match a directory: the candidate must continue with "/".
  const tail = dirOnly ? "(?=/)" : "(?=$|/)";
  let re;
  try {
    re = new RegExp(
      (anchored ? "^" : "(?:^|/)") + globToSource(pattern) + tail,
    );
  } catch {
    return null;
  }
  return { re, ops, negate, raw: pattern, origin, base: ruleBase };
}

/** Rule for one absolute path. Used to protect the guard's own files. */
function absoluteRule(abs, ops, origin) {
  const normalized = abs.split(path.sep).join("/").replace(/^\/+/, "");
  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return {
    re: new RegExp(`^${escaped}(?=$|/)`),
    ops,
    negate: false,
    raw: abs,
    origin,
    base: "/",
  };
}

// ============================================================================
// Matching
// ============================================================================

/** Stats, or undefined on any error. macOS gives EPERM for protected folders. */
function statOf(p) {
  try {
    return fs.statSync(p, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}

/** A path that cannot be stat is matched as a file. */
function isDir(p) {
  return Boolean(statOf(p)?.isDirectory());
}

/**
 * Candidates for an absolute path relative to `base`: each ancestor as a directory
 * ("a/", "a/b/") and the path itself. A rule that matches an ancestor matches
 * the full subtree, so `secrets/` protects all files in it.
 */
function relCandidates(abs, base, leafIsDir) {
  const rel = path.relative(base, abs).split(path.sep).join("/");
  if (!rel) return null;
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
  const parts = rel.split("/").filter(Boolean);
  if (!parts.length) return null;
  const out = [];
  for (let i = 1; i < parts.length; i++)
    out.push(parts.slice(0, i).join("/") + "/");
  out.push(parts.join("/"));
  if (leafIsDir) out.push(parts.join("/") + "/");
  return out;
}

function matchOne(abs, op, rules) {
  const leafIsDir = isDir(abs);
  const cache = new Map();
  let winner = null;
  let locked = null;
  for (const rule of rules) {
    let cands = cache.get(rule.base);
    if (cands === undefined) {
      cands = relCandidates(abs, rule.base, leafIsDir);
      cache.set(rule.base, cands);
    }
    if (!cands) continue;
    if (!cands.some((c) => rule.re.test(c))) continue;
    // A locked rule does not take part in "last match wins". Thus a "!" line
    // cannot remove it, and its ops do not remove the protection of other rules.
    if (rule.locked) {
      if (!locked && rule.ops & op) locked = rule;
    } else {
      winner = rule;
    }
  }
  if (locked) return { rule: locked, path: abs };
  if (!winner || winner.negate) return null;
  if (!(winner.ops & op)) return null;
  return { rule: winner, path: abs };
}

/** The real path. For a new file, the real path of its folder and the file name. */
function realPathOf(abs) {
  try {
    return fs.realpathSync(abs);
  } catch {
    // The path does not exist (for example, a new file to write).
  }
  try {
    return path.join(fs.realpathSync(path.dirname(abs)), path.basename(abs));
  } catch {
    return abs;
  }
}

/** Also match the symlink target, so that a link to .env is caught. */
function matchAbs(abs, op, rules) {
  const direct = matchOne(abs, op, rules);
  if (direct) return direct;
  const real = realPathOf(abs);
  if (real !== abs) return matchOne(real, op, rules);
  return null;
}

const isInside = (dir, target) => {
  const rel = path.relative(dir, target);
  return Boolean(rel) && !path.isAbsolute(rel) && rel.split(path.sep)[0] !== "..";
};

/**
 * A locked write target inside the folder `abs`. When a command removes or moves
 * the folder, it also removes the target. Symlinks are followed on both sides.
 */
function lockedInside(abs, rules) {
  const dirs = new Set([abs, realPathOf(abs)]);
  for (const rule of rules) {
    if (!rule.locked || !(rule.ops & WRITE)) continue;
    for (const target of new Set([rule.raw, realPathOf(rule.raw)])) {
      for (const dir of dirs) {
        if (isInside(dir, target)) return { rule, path: abs };
      }
    }
  }
  return null;
}

// ============================================================================
// Recursive-read check
// ============================================================================

const WALK_BUDGET = 20000;

/**
 * Find a protected entry in `dir`. This stops `grep -r x .`, `rg TODO` or
 * `tar czf a.tgz .` from reading a protected file in the tree. The walk is
 * breadth-first, so shallow files are found before the budget ends.
 */
function dirHasProtected(dir, op, rules) {
  const queue = [dir];
  let seen = 0;
  while (queue.length && seen <= WALK_BUDGET) {
    const current = queue.shift();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (++seen > WALK_BUDGET) break;
      const full = path.join(current, entry.name);
      const hit = matchAbs(full, op, rules);
      if (hit) return hit;
      if (
        entry.isDirectory() &&
        entry.name !== "node_modules" &&
        entry.name !== ".git"
      ) {
        queue.push(full);
      }
    }
  }
  return null;
}

// ============================================================================
// Config loading
// ============================================================================

/** Paths that a "!" line cannot unlock. Each item is [path, ops]. */
function lockedTargets() {
  return [
    [packageRoot(), WRITE],
    [globalFile(IGNORE_FILE), WRITE],
    [globalFile(SECRETMASK_CONFIG_FILE), ALL],
    [stateDir(), ALL],
    [copilotLauncherDir(), WRITE],
    [copilotHooksFile(), WRITE],
    [agyHooksFile(), WRITE],
    [codexHooksFile(), WRITE],
  ];
}

export function discoverFiles(cwd, global = globalFile(IGNORE_FILE)) {
  const chain = [];
  let dir = path.resolve(cwd || process.cwd());
  for (let i = 0; i < 16; i++) {
    const candidate = path.join(dir, IGNORE_FILE);
    if (candidate !== global) chain.push(candidate);
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  // Root-most first, so that the closest file has the last word.
  chain.reverse();
  return [global, ...chain];
}

/**
 * @param {string} cwd
 * @param {{ globalFile?: string, selfFiles?: string[] }} [options]
 */
export function loadState(cwd, options = {}) {
  const global = options.globalFile ?? globalFile(IGNORE_FILE);
  const files = discoverFiles(cwd, global);
  const rules = [];

  for (const line of BUILTIN_LINES) {
    const rule = compileRule(line, "/", "built-in");
    if (rule) rules.push(rule);
  }

  // The agent must not disarm the guard: write-protect the guard files and every
  // .agentignore, also the ones that do not exist yet.
  const selfTargets = new Set([
    ENGINE_FILE,
    ...(options.selfFiles ?? []),
    ...files,
  ]);
  for (const target of selfTargets) {
    rules.push(absoluteRule(target, WRITE, "self-protect"));
  }

  let recursive = true;
  const existing = [];
  for (const file of files) {
    if (!statOf(file)?.isFile()) continue;
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    existing.push(file);
    const base = file === global ? os.homedir() : path.dirname(file);
    text.split(/\r?\n/).forEach((line, index) => {
      const trimmed = line.trim();
      if (trimmed.startsWith("%")) {
        const m = /^%\s*recursive\s*=\s*(on|off|true|false)\s*$/i.exec(trimmed);
        if (m) recursive = /^(on|true)$/i.test(m[1]);
        return;
      }
      const rule = compileRule(line, base, `${file}:${index + 1}`);
      if (rule) rules.push(rule);
    });
  }

  for (const [target, ops] of lockedTargets()) {
    rules.push({ ...absoluteRule(target, ops, "self-protect"), locked: true });
  }

  return { rules, files: existing, recursive };
}

// ============================================================================
// Shell commands
// ============================================================================

const TOKEN_SPLIT = /[\s;|&<>(){}"'`$=,:]+/;
const GLOB_CHARS = /[*?[]/;

/** The values of these flags are glob filters, not paths to open. */
const FILTER_FLAG =
  /^-(i?name|i?path|whole?name|i?regex|newer|maxdepth|mindepth|--glob|--iglob)$/;

/**
 * Commands that print resolved variables, which can include values from .env.
 * `docker compose up` is allowed: it reads .env but does not print it.
 */
function envEcho(cmd) {
  return (
    /\bdocker\s+compose\b[^;|&]*\b(config|convert)\b/.test(cmd) ||
    /\bdocker[\s-]compose\b[^;|&]*\benv\b/.test(cmd) ||
    /\bdocker\s+(inspect|exec|run)\b[^;|&]*\benv\b/.test(cmd) ||
    /\bdocker\s+inspect\b/.test(cmd)
  );
}

/**
 * Commands that can remove, move, or lock a full folder tree. Inline code
 * (`python -c`, `node -e`) can do the same.
 */
function treeChangeIntent(cmd) {
  return (
    /(^|[\s;&|(`/])(rm|rmdir|mv|unlink|shred|trash|chmod|chown|chgrp)(?=\s|$)/.test(cmd) ||
    /\bfind\b[^;|&]*\s-delete\b/.test(cmd) ||
    /\brsync\b[^;|&]*\s--(remove-source-files|delete)/.test(cmd) ||
    /\bgit\s+clean\b/.test(cmd) ||
    /\b(python[0-9.]*|node|deno|bun|perl|ruby|php|lua)\b[^;|&]*\s-(c|e|-eval)\b/.test(cmd)
  );
}

/** Commands that can read a full directory tree. */
function recursionTarget(cmd) {
  return (
    /(^|[;&|]\s*|\s)(rg|ag|ack|rep)\b/.test(cmd) ||
    /\bgrep\b[^;|&]*\s-[A-Za-z]*[rR]/.test(cmd) ||
    /\bgit\s+(grep|archive)\b/.test(cmd) ||
    /\b(tar|zip|7z|rsync|scp|cp|docker\s+(cp|save|build)|kubectl\s+cp)\b/.test(
      cmd,
    ) ||
    /\bfind\b[^;|&]*\s-exec(?:dir)?\b/.test(cmd)
  );
}

/**
 * A command can write if it has a redirection or a command that changes files or
 * runs code. This check is wide on purpose. It is only used for write-only rules,
 * and it stops edits such as `python -c "open('.agentignore','w')"`.
 */
function writeIntent(cmd) {
  return (
    />>?[^&]/.test(cmd) ||
    /\b(tee|dd|truncate|sed|perl|awk|python[0-9.]*|node|deno|bun|ruby|php|lua|sh|bash|zsh|xargs|eval|exec|env|cp|mv|rm|rmdir|ln|install|touch|mkdir|chmod|chown|rsync|scp|unzip|patch|git\s+(checkout|restore|apply|clean))\b/.test(
      cmd,
    )
  );
}

function expandHome(value) {
  return value === "~" || value.startsWith("~/")
    ? path.join(os.homedir(), value.slice(1))
    : value;
}

function expandToken(token, cwd) {
  const out = [];
  const expanded = expandHome(token);
  if (GLOB_CHARS.test(expanded) && typeof fs.globSync === "function") {
    try {
      const matches = fs.globSync(expanded, {
        cwd,
        exclude: (p) => String(p?.name ?? p).includes("node_modules"),
      });
      for (let i = 0; i < matches.length && i < 2000; i++) {
        out.push(path.resolve(cwd, matches[i]));
      }
    } catch {
      // A glob that does not parse: use the literal test below.
    }
  }
  out.push(path.resolve(cwd, expanded));
  return out;
}

function display(abs, cwd) {
  const rel = path.relative(cwd, abs);
  return rel && !rel.startsWith("..") ? rel : abs;
}

// ============================================================================
// Tool classification
// ============================================================================

/** Shell tools: Claude Code, Copilot CLI, VS Code Copilot, agy. */
const SHELL_TOOLS = new Set(["bash", "powershell", "run_in_terminal", "shell", "run_command"]);

/** File tools whose names the regex below does not match. */
const FILE_TOOLS = new Set(["notebookedit", "multiedit", "ls"]);
const FILE_TOOL_NAME =
  /(^|[_-])(read|write|edit|patch|file|files|glob|cat|grep|find|ls|view|create|dir|directory|search)([_-]|$)/i;

/** Tools that read file contents in a full tree. */
const SEARCH_TOOL = /grep|semantic_search/i;

// agy uses PascalCase keys, for example { Path } or { TargetFile }.
const PATH_KEYS = [
  "file_path",
  "filePath",
  "notebook_path",
  "path",
  "dirPath",
  "Path",
  "AbsolutePath",
  "TargetFile",
  "DirectoryPath",
  "SearchPath",
  "SearchDirectory",
];
const PATH_LIST_KEYS = ["filePaths", "files", "paths"];

function opsForTool(lower) {
  if (/(^|[_-])(write|create)([_-]|$)|^create|^write/.test(lower)) return WRITE;
  if (/edit|replace|patch|insert|delete|rename|move/.test(lower)) return ALL;
  return READ;
}

/** Paths named in the header lines of a patch from the `apply_patch` tool. */
function patchPaths(text) {
  const out = [];
  const re =
    /^\*\*\* (?:Add|Update|Delete) File:\s*(.+)$|^\*\*\* Move to:\s*(.+)$/gm;
  let m;
  while ((m = re.exec(text))) out.push((m[1] ?? m[2]).trim());
  return out;
}

function collectPaths(input) {
  const out = [];
  const take = (obj) => {
    if (!obj || typeof obj !== "object") return;
    for (const key of PATH_KEYS) {
      if (typeof obj[key] === "string" && obj[key].trim()) out.push(obj[key]);
    }
    for (const key of PATH_LIST_KEYS) {
      if (Array.isArray(obj[key])) {
        for (const v of obj[key])
          if (typeof v === "string" && v.trim()) out.push(v);
      }
    }
  };
  take(input);
  // For example, multi_replace_string_in_file: { replacements: [{ filePath }] }.
  for (const value of Object.values(input)) {
    if (Array.isArray(value)) for (const item of value) take(item);
  }
  return out;
}

// ============================================================================
// Evaluation
// ============================================================================

/**
 * Decide if a tool call must be blocked.
 *
 * @param {{ tool: string, input: object, cwd?: string }} call
 * @param {{ globalFile?: string, selfFiles?: string[] }} [options]
 * @returns {{ block: true, reason: string } | null}
 */
export function evaluate(call, options = {}) {
  const cwd = path.resolve(call.cwd || process.cwd());
  const st = loadState(cwd, options);
  if (!st.rules.length) return null;
  const tool = String(call.tool ?? "");
  const lower = tool.toLowerCase();
  const input = call.input && typeof call.input === "object" ? call.input : {};

  const blocked = (hit, verb, target) => ({
    block: true,
    reason: `agentignore: ${verb} ${target} is protected by "${hit.rule.raw}" (${hit.rule.origin}). Do not try other ways to access it.`,
  });
  const parentBlock = (hit) => ({
    block: true,
    reason: `agentignore: command touching ${display(hit.path, cwd)} can remove or move ${hit.rule.raw}, which is protected (${hit.rule.origin}). Do not try other ways to access it.`,
  });
  const recursiveBlock = (hit, what) => ({
    block: true,
    reason: `agentignore: ${what} could read ${display(hit.path, cwd)}, protected by "${hit.rule.raw}" (${hit.rule.origin}). Narrow the search path.`,
  });

  // ---- shell: check each argument token, then check for recursive reads
  if (SHELL_TOOLS.has(lower)) {
    const raw = input.command ?? input.CommandLine;
    const cmd = typeof raw === "string" ? raw : "";
    if (!cmd.trim()) return null;
    const op = READ | (writeIntent(cmd) ? WRITE : 0);
    const scanned = new Set();
    let changedDirRules;
    for (const part of shellCommands(cmd)) {
      // A recognized temporary-file update has one literal cd. Keep the
      // caller's protections and also check rules local to that directory.
      const base = part.cwd ?? cwd;
      if (base !== cwd) changedDirRules ??= loadState(base, options).rules;
      const treeChange = treeChangeIntent(part.text);
      const recursive = st.recursive && (recursionTarget(part.text) || envEcho(part.text));
      const inputs = recursive ? readOperands(part.words) : null;
      const dirs = new Set();
      let prev = "";
      for (const token of pathText(part).split(TOKEN_SPLIT)) {
        const isFilterValue = FILTER_FLAG.test(prev);
        prev = token;
        if (!token || token.startsWith("-") || isFilterValue) continue;
        for (const abs of expandToken(token, base)) {
          const hit = matchAbs(abs, op, st.rules) ||
            (base !== cwd && matchAbs(abs, op, changedDirRules));
          if (hit) return blocked(hit, "command touching", display(abs, cwd));
          const inside = treeChange ? lockedInside(abs, st.rules) : null;
          if (inside) return parentBlock(inside);
          if (recursive && !inputs && dirs.size < 3 && isDir(abs)) dirs.add(abs);
        }
      }
      if (!recursive) continue;
      if (inputs) {
        for (const input of inputs) {
          const abs = path.resolve(cwd, expandHome(input));
          const hit = matchAbs(abs, op, st.rules);
          if (hit) return blocked(hit, "command touching", display(abs, cwd));
          if (isDir(abs)) dirs.add(abs);
        }
      } else if (!dirs.size) {
        dirs.add(cwd);
      }
      for (const dir of dirs) {
        if (scanned.has(dir)) continue;
        scanned.add(dir);
        const hit = dirHasProtected(dir, READ, st.rules);
        if (hit) return recursiveBlock(hit, "recursive command");
      }
    }
    return null;
  }

  // ---- file tools
  if (!FILE_TOOLS.has(lower) && !FILE_TOOL_NAME.test(tool)) return null;
  const op = opsForTool(lower);
  const targets = collectPaths(input);
  if (lower === "apply_patch" && typeof input.input === "string") {
    targets.push(...patchPaths(input.input));
  }

  for (const target of targets) {
    const abs = path.resolve(cwd, expandHome(target));
    const hit = matchAbs(abs, op, st.rules);
    if (hit) return blocked(hit, tool, target);
  }

  // A search reads a full tree, so a clean root path is not enough.
  if (st.recursive && SEARCH_TOOL.test(tool)) {
    const rootArg =
      [input.path, input.Path, input.SearchPath, input.SearchDirectory].find(
        (v) => typeof v === "string" && v.trim(),
      ) ?? ".";
    const root = path.resolve(cwd, expandHome(rootArg));
    if (isDir(root)) {
      const hit = dirHasProtected(root, READ, st.rules);
      if (hit) return recursiveBlock(hit, `search of ${display(root, cwd)}`);
    }
  }
  return null;
}

// ============================================================================
// Hook input
// ============================================================================

/**
 * Normalize hook input from Claude Code (tool_name, tool_input), VS Code Copilot
 * (tool_name, tool_input), Copilot CLI (toolName, toolArgs as a JSON string) and
 * agy (toolCall: { name, args }).
 */
export function parseHookInput(raw) {
  const data = JSON.parse(raw || "{}");
  const tool = data.tool_name ?? data.toolName ?? data.toolCall?.name ?? "";
  let input =
    data.tool_input ?? data.toolArgs ?? data.toolInput ?? data.toolCall?.args ?? {};
  if (typeof input === "string") {
    try {
      input = JSON.parse(input);
    } catch {
      input = {};
    }
  }
  // An agy run_command can run in another folder than the agent.
  const cwd = typeof input?.Cwd === "string" && input.Cwd ? input.Cwd : data.cwd;
  return { tool, input, cwd };
}

export async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}
