// Find the runtime of the project in the current folder, for example node or python, and its version.
// Ported from pi-footer src/widgets/project/runtime.ts.
import { execFile } from "node:child_process";
import { readdir } from "node:fs/promises";

const VERSION_TIMEOUT_MS = 1000;

// The first runtime whose files are in the folder is used.
export const RUNTIME_DEFINITIONS = [
  {
    name: "bun",
    files: ["bun.lock", "bun.lockb"],
    versionCommands: [
      {
        command: "bun",
        args: ["--version"],
        parse: (output) => /\bv?([0-9][^\s]*)/i.exec(output)?.[1],
      },
    ],
    icons: { emoji: "🥟", nerd: "", text: "" },
    color: "pi:warning",
  },
  {
    name: "deno",
    files: ["deno.json", "deno.jsonc", "deno.lock"],
    versionCommands: [
      {
        command: "deno",
        args: ["--version"],
        parse: (output) => /deno\s+([0-9][^\s]*)/i.exec(output)?.[1],
      },
    ],
    icons: { emoji: "🦕", nerd: "", text: "" },
    color: "pi:syntaxType",
  },
  {
    name: "lua",
    files: ["stylua.toml", ".stylua.toml", ".luarc.json", ".luarc.jsonc", "init.lua"],
    matchesEntry: (entry) => entry.name === "lua" || (entry.isFile && entry.name.endsWith(".lua")),
    versionCommands: [
      { command: "lua", args: ["-v"], parse: (output) => /Lua\s+([0-9][^\s]*)/i.exec(output)?.[1] },
      {
        command: "luajit",
        args: ["-v"],
        parse: (output) => /LuaJIT\s+([0-9][^\s]*)/i.exec(output)?.[1],
      },
    ],
    icons: { emoji: "🌙", nerd: "", text: "" },
    color: "pi:accent",
  },
  {
    name: "node",
    files: ["package.json", ".nvmrc", ".node-version"],
    versionCommands: [
      {
        command: "node",
        args: ["--version"],
        parse: (output) => /\bv?([0-9][^\s]*)/i.exec(output)?.[1],
      },
    ],
    icons: { emoji: "⬢", nerd: "", text: "" },
    color: "pi:success",
  },
  {
    name: "python",
    files: ["pyproject.toml", "requirements.txt", "setup.py", "setup.cfg", "Pipfile", ".python-version"],
    versionCommands: [
      {
        command: "python3",
        args: ["--version"],
        parse: (output) => /Python\s+([0-9][^\s]*)/i.exec(output)?.[1],
      },
      {
        command: "python",
        args: ["--version"],
        parse: (output) => /Python\s+([0-9][^\s]*)/i.exec(output)?.[1],
      },
    ],
    icons: { emoji: "🐍", nerd: "", text: "" },
    color: "pi:warning",
  },
  {
    name: "go",
    files: ["go.mod"],
    versionCommands: [
      {
        command: "go",
        args: ["version"],
        parse: (output) => /go version go([0-9][^\s]*)/i.exec(output)?.[1],
      },
    ],
    icons: { emoji: "🐹", nerd: "", text: "" },
    color: "pi:syntaxType",
  },
  {
    name: "rust",
    files: ["Cargo.toml"],
    versionCommands: [
      {
        command: "rustc",
        args: ["--version"],
        parse: (output) => /rustc\s+([0-9][^\s]*)/i.exec(output)?.[1],
      },
    ],
    icons: { emoji: "🦀", nerd: "", text: "" },
    color: "pi:error",
  },
  {
    name: "java",
    files: ["pom.xml", "build.gradle", "build.gradle.kts"],
    versionCommands: [
      {
        command: "java",
        args: ["-version"],
        parse: (output) => /(?:openjdk|java)\s+version\s+"?([0-9][^"\s]*)/i.exec(output)?.[1],
      },
    ],
    icons: { emoji: "☕", nerd: "", text: "" },
    color: "pi:warning",
  },
  {
    name: "ruby",
    files: ["Gemfile", ".ruby-version"],
    versionCommands: [
      {
        command: "ruby",
        args: ["--version"],
        parse: (output) => /ruby\s+([0-9][^\s]*)/i.exec(output)?.[1],
      },
    ],
    icons: { emoji: "💎", nerd: "", text: "" },
    color: "pi:error",
  },
  {
    name: "php",
    files: ["composer.json"],
    versionCommands: [
      {
        command: "php",
        args: ["--version"],
        parse: (output) => /PHP\s+([0-9][^\s]*)/i.exec(output)?.[1],
      },
    ],
    icons: { emoji: "🐘", nerd: "", text: "" },
    color: "pi:accent",
  },
];

function prefixVersion(version) {
  const trimmed = version.trim();
  if (!trimmed) return trimmed;
  return trimmed.toLowerCase().startsWith("v") ? trimmed : `v${trimmed}`;
}

/** The version text. The compact style keeps the major version, and the minor version for python, go, and bun. */
export function runtimeText(info, displayVersion, style) {
  if (!displayVersion || !info.version) return info.name;
  if (style !== "compact") return `${info.name} ${info.version}`;
  const match = /^v([0-9]+)(?:\.([0-9]+))?/i.exec(info.version);
  if (!match) return info.version;
  const [, major, minor] = match;
  if (["python", "go", "bun"].includes(info.name) && minor !== undefined) return `v${major}.${minor}`;
  return `v${major}`;
}

function runVersion({ command, args, parse }) {
  return new Promise((resolve) => {
    execFile(
      command,
      [...args],
      { encoding: "utf8", timeout: VERSION_TIMEOUT_MS, windowsHide: true },
      (err, stdout, stderr) => {
        const output = `${stdout ?? ""}\n${stderr ?? ""}`;
        if (err && output.trim().length === 0) return resolve(undefined);
        const parsed = parse(output);
        resolve(parsed ? prefixVersion(parsed) : undefined);
      },
    );
  });
}

/** `{ name, version?, icon, color }` for the folder, or null. Never rejects. */
export async function detectRuntime(cwd, displayVersion = true) {
  let entries;
  try {
    entries = (await readdir(cwd, { withFileTypes: true })).map((e) => ({ name: e.name, isFile: e.isFile() }));
  } catch {
    return null;
  }
  const files = new Set(entries.filter((e) => e.isFile).map((e) => e.name));
  for (const def of RUNTIME_DEFINITIONS) {
    const found =
      def.files.some((f) => files.has(f)) || (def.matchesEntry ? entries.some((e) => def.matchesEntry(e)) : false);
    if (!found) continue;
    let version;
    if (displayVersion) {
      for (const cmd of def.versionCommands) {
        version = await runVersion(cmd);
        if (version) break;
      }
    }
    return { name: def.name, version, icon: def.icons.nerd, color: def.color };
  }
  return null;
}
