// Terminal I/O for the config UI: raw mode, alternate screen, keys, and resize.
import readline from "node:readline";

const ENTER_SCREEN = "\x1b[?1049h\x1b[?25l";
const LEAVE_SCREEN = "\x1b[0m\x1b[?25h\x1b[?1049l";
export const ESCAPE_TIMEOUT_MS = 50;

const NAMES = {
  up: "up",
  down: "down",
  left: "left",
  right: "right",
  return: "enter",
  enter: "enter",
  escape: "escape",
  backspace: "backspace",
  pageup: "pageup",
  pagedown: "pagedown",
  space: "space",
  tab: "tab",
};

/** Change a readline keypress into `{ name, ch }`. `ch` is set only for a printable character. */
export function toKey(str, key = {}) {
  if (key.ctrl && key.name === "c") return { name: "ctrl-c" };
  if (key.ctrl && key.name === "s") return { name: "ctrl-s" };
  // readline marks a single Esc as meta, so check it before the meta keys.
  if (key.name === "escape") return { name: "escape" };
  if (key.ctrl || key.meta) return { name: "other" };
  const name = NAMES[key.name];
  if (name === "space") return { name, ch: " " };
  if (name) return { name };
  if (typeof str === "string" && [...str].length === 1 && !/\p{C}/u.test(str)) return { name: "char", ch: str };
  return { name: "other" };
}

/**
 * Start raw mode and the alternate screen. Throws when raw mode cannot start.
 * `onKey(key)` gets each key. `onResize()` runs when the size changes.
 */
export function openTerminal({ input, output, onKey, onResize }) {
  // readline waits this long after Esc for the rest of a key sequence. The default is 500 ms.
  readline.emitKeypressEvents(input, { escapeCodeTimeout: ESCAPE_TIMEOUT_MS });
  input.setRawMode(true);
  const keyListener = (str, key) => onKey(toKey(str, key));
  input.on("keypress", keyListener);
  output.on("resize", onResize);
  input.resume();
  output.write(ENTER_SCREEN);

  let closed = false;
  return {
    size: () => ({ columns: output.columns ?? 80, rows: output.rows ?? 24 }),
    draw(lines) {
      if (closed) return;
      output.write(`\x1b[H${lines.map((line) => `${line}\x1b[K`).join("\r\n")}\x1b[J`);
    },
    close() {
      if (closed) return;
      closed = true;
      input.off("keypress", keyListener);
      output.off("resize", onResize);
      try {
        input.setRawMode(false);
      } catch {
        // The terminal is gone. Nothing to restore.
      }
      input.pause();
      output.write(LEAVE_SCREEN);
    },
  };
}
