// JSON file helpers for the CLI.
import * as fs from "node:fs";
import path from "node:path";

export function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `{ value }`, `{ missing: true }`, or `{ error }`. */
export function readJson(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return { missing: true };
    return { error: `${err.code ?? "ERROR"}: cannot read ${file}` };
  }
  try {
    return { value: JSON.parse(text) };
  } catch (err) {
    return { error: `${file} is not valid JSON (${err.message})` };
  }
}

/**
 * Write a file through a temp file and a rename, so a crash cannot leave half a file.
 * A symlink is followed, so a settings file in a dotfiles repo stays a symlink.
 */
export function writeFileAtomic(file, text) {
  let target = file;
  let mode;
  try {
    target = fs.realpathSync(file);
    mode = fs.statSync(target).mode & 0o777;
  } catch {
    // The file does not exist yet.
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temp, text, mode === undefined ? undefined : { mode });
    fs.renameSync(temp, target);
  } catch (err) {
    fs.rmSync(temp, { force: true });
    throw err;
  }
}

export function writeJson(file, value) {
  writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`);
}

export const errorText = (err) => `${err.code ?? "ERROR"}: cannot write ${err.path ?? ""}`.trim();
