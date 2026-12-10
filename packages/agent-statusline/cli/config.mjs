// agent-statusline config: edit the config file in a terminal UI.
import * as fs from "node:fs";
import { configFile } from "../core/paths.mjs";
import { errorText, writeFileAtomic } from "./files.mjs";
import { previewData, previewLines } from "./preview.mjs";
import { renderFrame } from "./ui/frame.mjs";
import { BAD_FILE_HINTS, NOT_A_TTY } from "./ui/labels.mjs";
import { isDirty, loadModel, markSaved, saveText } from "./ui/model.mjs";
import { askOverwrite, createState, handleKey, previewConfig } from "./ui/screens.mjs";
import { openTerminal } from "./ui/terminal.mjs";

const SIGNAL_CODES = { SIGTERM: 143, SIGHUP: 129 };

export const recoveryFile = (file) => `${file}.unsaved.json`;

/** The file text, null when the file does not exist. Other read errors throw. */
function readText(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

/**
 * Run the config UI. Returns the exit code.
 * Options for tests: `env`, `input`, `output`, `errors`, `cwd`, `now`, `data` (preview data),
 * `renderPreview` (in place of previewLines), and `signals` (the process to listen on).
 */
export async function runConfig(options = {}) {
  const {
    env = process.env,
    input = process.stdin,
    output = process.stdout,
    errors = process.stderr,
    cwd = process.cwd(),
    now = Date.now(),
    renderPreview = previewLines,
    signals = process,
  } = options;
  const file = configFile(env);

  if (!input.isTTY || !output.isTTY) {
    errors.write(`${NOT_A_TTY(file)}\n`);
    return 1;
  }

  let model;
  try {
    model = loadModel(file, readText(file));
  } catch (err) {
    const why = err.code ? `${err.code}: cannot read ${file}` : err.message;
    errors.write(`agent-statusline config: ${why}\n${BAD_FILE_HINTS.join("\n")}\n`);
    return 1;
  }

  const recovery = recoveryFile(file);
  const note = fs.existsSync(recovery) ? `Unsaved edits from an earlier run: ${recovery}` : "";
  const state = createState(model, { note });
  const data = options.data ?? (await previewData({ cwd, env, now }));

  return new Promise((resolve) => {
    let term;
    let done = false;

    const finish = (code, { recover = false, error } = {}) => {
      if (done) return;
      done = true;
      term?.close();
      for (const signal of Object.keys(SIGNAL_CODES)) signals.off(signal, onSignal);
      let saved = "";
      if (recover && isDirty(model)) {
        try {
          writeFileAtomic(recovery, saveText(model));
          saved = `Unsaved edits: ${recovery}`;
        } catch {
          saved = "The unsaved edits are lost.";
        }
      }
      if (error) errors.write(`agent-statusline config: error: ${error.message ?? error}\n`);
      if (saved) errors.write(`${saved}\n`);
      resolve(code);
    };

    const crash = (error) => finish(1, { recover: true, error });

    function onSignal(signal) {
      finish(SIGNAL_CODES[signal] ?? 1, { recover: true });
    }

    const draw = () => {
      const size = term.size();
      const config = previewConfig(state);
      const preview = renderPreview(config, data, { width: size.columns, env });
      term.draw(renderFrame(state, size, config, preview));
    };

    const save = ({ exit, force }) => {
      const text = saveText(model);
      if (!force) {
        let disk;
        try {
          disk = readText(file);
        } catch {
          // The write below shows the error.
          disk = model.diskText;
        }
        if (disk !== model.diskText) {
          askOverwrite(state, exit);
          return;
        }
      }
      try {
        writeFileAtomic(file, text);
      } catch (err) {
        state.status = "save-failed";
        state.message = `Save failed: ${errorText(err)}`;
        return;
      }
      markSaved(model, text);
      state.status = "saved";
      state.message = `Saved ${file}`;
      if (exit) finish(0);
    };

    const onKey = (key) => {
      if (done) return;
      try {
        const size = term.size();
        const effect = handleKey(state, key, size, Math.max(1, size.rows - 12));
        if (effect?.type === "exit") return finish(effect.code);
        if (effect?.type === "save") save(effect);
        if (!done) draw();
      } catch (err) {
        crash(err);
      }
    };

    const onResize = () => {
      if (done) return;
      try {
        draw();
      } catch (err) {
        crash(err);
      }
    };

    try {
      term = openTerminal({ input, output, onKey, onResize });
    } catch (err) {
      done = true;
      errors.write(`agent-statusline config: cannot use the terminal: ${err.message}\n`);
      resolve(1);
      return;
    }
    for (const signal of Object.keys(SIGNAL_CODES)) signals.on(signal, onSignal);
    onResize();
  });
}
