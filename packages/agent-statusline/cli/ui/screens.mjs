// The config UI screens: state, key handling, and screen content. No I/O.
// handleKey changes the state and returns an effect for the caller to do:
// `{ type: "save", exit, force }` or `{ type: "exit", code }`.
import {
  CONFIRM_EXIT_MENU,
  HINTS,
  MAIN_MENU,
  MIN_COLUMNS,
  MIN_ROWS,
  OVERWRITE_MENU,
  TITLES,
  WIDGET_LIST,
  widgetLabel,
} from "./labels.mjs";
import {
  addLine,
  addWidget,
  applyPreset,
  backspaceField,
  changeField,
  cloneWidget,
  deleteLine,
  deleteWidget,
  fieldText,
  globalFields,
  isDirty,
  moveLine,
  moveWidget,
  presetNames,
  renderConfig,
  terminalFields,
  toggleWidget,
  typeIntoField,
  widgetFields,
  widgetSummary,
  withPreset,
} from "./model.mjs";

export function createState(model, { note = "" } = {}) {
  return {
    model,
    screen: "main",
    stack: [],
    sel: {},
    line: 0,
    filter: "",
    confirm: null,
    pending: null,
    status: "",
    message: "",
    note,
    smallQuit: false,
  };
}

export function isTooSmall(size) {
  return size.columns < MIN_COLUMNS || size.rows < MIN_ROWS;
}

/** The title state: "Save failed", "Unsaved", "Saved", "New file", or "". */
export function statusLabel(state) {
  const dirty = isDirty(state.model);
  if (dirty && state.status === "save-failed") return "Save failed";
  if (dirty) return "Unsaved";
  if (state.status === "saved") return "Saved";
  if (state.model.isNew) return "New file";
  return "";
}

/** The config that the preview shows. On the presets screen, it is the selected preset. */
export function previewConfig(state) {
  if (state.screen === "presets") {
    const name = presetNames()[selected(state)];
    if (name) return withPreset(state.model, name);
  }
  return renderConfig(state.model);
}

// Navigation.

function open(state, screen) {
  state.stack.push(state.screen);
  state.screen = screen;
  state.sel[screen] = 0;
}

function back(state) {
  state.screen = state.stack.pop() ?? "main";
}

function selected(state) {
  return state.sel[state.screen] ?? 0;
}

function select(state, index) {
  const count = rowCount(state);
  state.sel[state.screen] = count === 0 ? 0 : Math.min(count - 1, Math.max(0, index));
}

function moveSelection(state, key, page) {
  const count = rowCount(state);
  if (count === 0) return false;
  const now = selected(state);
  if (key.name === "up") state.sel[state.screen] = (now - 1 + count) % count;
  else if (key.name === "down") state.sel[state.screen] = (now + 1) % count;
  else if (key.name === "pageup") select(state, now - page);
  else if (key.name === "pagedown") select(state, now + page);
  else return false;
  return true;
}

function currentLine(state) {
  return state.model.config.lines[state.line] ?? [];
}

function currentWidget(state) {
  return currentLine(state)[state.sel.widgets ?? 0];
}

function filteredWidgets(state) {
  const filter = state.filter.toLowerCase();
  if (!filter) return WIDGET_LIST;
  return WIDGET_LIST.filter((w) => `${w.type} ${w.label} ${w.group}`.toLowerCase().includes(filter));
}

function fieldsFor(state) {
  if (state.screen === "edit") return widgetFields(currentWidget(state));
  if (state.screen === "global") return globalFields(state.model);
  if (state.screen === "terminal") return terminalFields(state.model);
  return [];
}

function rowCount(state) {
  switch (state.screen) {
    case "main":
      return MAIN_MENU.length;
    case "lines":
      return state.model.config.lines.length;
    case "widgets":
      return currentLine(state).length;
    case "add":
      return filteredWidgets(state).length;
    case "presets":
      return presetNames().length;
    case "edit":
    case "global":
    case "terminal":
      return fieldsFor(state).length;
    case "confirm-exit":
      return CONFIRM_EXIT_MENU.length;
    case "overwrite":
      return OVERWRITE_MENU.length;
    default:
      return 0;
  }
}

function changed(state) {
  state.status = "";
  state.message = "";
}

/** Ctrl+C, esc, or q on the main menu. */
function requestExit(state) {
  if (!isDirty(state.model)) return { type: "exit", code: 0 };
  open(state, "confirm-exit");
  return undefined;
}

function confirm(state, text, yes) {
  state.confirm = { text, yes };
  open(state, "confirm");
}

// Keys.

/** `key` is `{ name, ch }`. `size` is `{ columns, rows }`. */
export function handleKey(state, key, size, page = 5) {
  state.message = "";
  if (key.name === "ctrl-c") {
    if (state.screen === "confirm-exit" || state.smallQuit) return { type: "exit", code: 130 };
    if (isTooSmall(size) && isDirty(state.model)) {
      state.smallQuit = true;
      return undefined;
    }
    return requestExit(state);
  }
  if (isTooSmall(size)) return smallKey(state, key);
  state.smallQuit = false;
  if (key.name === "ctrl-s" && state.screen !== "overwrite") return { type: "save", exit: false };

  const handler = HANDLERS[state.screen];
  if (handler) {
    clampSelection(state);
    return handler(state, key, page);
  }
  return undefined;
}

function smallKey(state, key) {
  if (state.smallQuit) {
    if (key.ch === "s") return { type: "save", exit: true };
    if (key.ch === "x") return { type: "exit", code: 0 };
    return undefined;
  }
  if (key.ch !== "q") return undefined;
  if (!isDirty(state.model)) return { type: "exit", code: 0 };
  state.smallQuit = true;
  return undefined;
}

function clampSelection(state) {
  select(state, selected(state));
}

const HANDLERS = {
  main(state, key, page) {
    if (moveSelection(state, key, page)) return undefined;
    if (key.name === "escape" || key.ch === "q") return requestExit(state);
    if (key.name !== "enter") return undefined;
    const item = MAIN_MENU[selected(state)];
    if (item.id === "save-exit") return { type: "save", exit: true };
    if (item.id === "discard-exit") return { type: "exit", code: 0 };
    open(state, item.id);
    return undefined;
  },

  lines(state, key, page) {
    if (moveSelection(state, key, page)) return undefined;
    const { model } = state;
    const index = selected(state);
    const lines = model.config.lines;
    if (key.name === "escape") back(state);
    else if (key.name === "enter" && lines.length > 0) {
      state.line = index;
      open(state, "widgets");
    } else if (key.ch === "a") {
      select(state, addLine(model, lines.length === 0 ? -1 : index));
      changed(state);
    } else if ((key.ch === "w" || key.ch === "s") && lines.length > 1) {
      const to = moveLine(model, index, key.ch === "w" ? -1 : 1);
      if (to !== index) changed(state);
      select(state, to);
    } else if (key.ch === "d" && lines.length > 0) {
      const remove = () => {
        state.sel.lines = deleteLine(model, index);
        changed(state);
      };
      if (lines[index].length === 0) remove();
      else confirm(state, `Delete line ${index + 1} and its ${lines[index].length} widget(s)?`, remove);
    }
    return undefined;
  },

  widgets(state, key, page) {
    if (moveSelection(state, key, page)) return undefined;
    const { model } = state;
    const index = selected(state);
    const line = currentLine(state);
    const widget = line[index];
    if (key.name === "escape") back(state);
    else if (key.ch === "a") {
      state.filter = "";
      open(state, "add");
    } else if (!widget) return undefined;
    else if (key.name === "enter" || key.ch === "e") {
      if (widget.unknown) state.message = "A widget of an unknown type cannot be edited";
      else open(state, "edit");
    } else if (key.name === "space") {
      if (toggleWidget(model, state.line, index)) changed(state);
    } else if (key.ch === "r") {
      if (toggleWidget(model, state.line, index, "raw")) changed(state);
    } else if (key.ch === "c") {
      const to = cloneWidget(model, state.line, index);
      if (to !== index) changed(state);
      select(state, to);
    } else if (key.ch === "d") {
      select(state, deleteWidget(model, state.line, index));
      changed(state);
    } else if (key.ch === "w" || key.ch === "s") {
      const to = moveWidget(model, state.line, index, key.ch === "w" ? -1 : 1);
      if (to !== index) changed(state);
      select(state, to);
    }
    return undefined;
  },

  add(state, key, page) {
    if (key.name === "up" || key.name === "down" || key.name === "pageup" || key.name === "pagedown") {
      moveSelection(state, key, page);
    } else if (key.name === "escape") back(state);
    else if (key.name === "backspace") {
      state.filter = [...state.filter].slice(0, -1).join("");
      state.sel.add = 0;
    } else if (key.ch !== undefined) {
      state.filter += key.ch;
      state.sel.add = 0;
    } else if (key.name === "enter") {
      const item = filteredWidgets(state)[selected(state)];
      if (!item) return undefined;
      const after = currentLine(state).length === 0 ? -1 : (state.sel.widgets ?? 0);
      const to = addWidget(state.model, state.line, after, item.type);
      back(state);
      state.sel.widgets = to;
      changed(state);
    }
    return undefined;
  },

  edit: fieldScreen,
  global: fieldScreen,
  terminal: fieldScreen,

  presets(state, key, page) {
    if (moveSelection(state, key, page)) return undefined;
    if (key.name === "escape") back(state);
    else if (key.name === "enter") {
      const name = presetNames()[selected(state)];
      confirm(state, `Replace all lines with the preset "${name}"?`, () => {
        applyPreset(state.model, name);
        changed(state);
        state.message = `Preset "${name}" applied`;
      });
    }
    return undefined;
  },

  confirm(state, key) {
    if (key.ch === "y") {
      const { yes } = state.confirm;
      state.confirm = null;
      back(state);
      yes();
    } else if (key.ch === "n" || key.name === "escape") {
      state.confirm = null;
      back(state);
    }
    return undefined;
  },

  "confirm-exit"(state, key, page) {
    if (moveSelection(state, key, page)) return undefined;
    let id;
    if (key.name === "enter") id = CONFIRM_EXIT_MENU[selected(state)].id;
    else if (key.ch === "s") id = "save-exit";
    else if (key.ch === "x") id = "discard-exit";
    else if (key.name === "escape" || key.ch === "r") id = "back";
    if (id === "save-exit") return { type: "save", exit: true };
    if (id === "discard-exit") return { type: "exit", code: 0 };
    if (id === "back") back(state);
    return undefined;
  },

  overwrite(state, key, page) {
    if (moveSelection(state, key, page)) return undefined;
    const choice = key.name === "enter" ? OVERWRITE_MENU[selected(state)].id : undefined;
    if (choice === "overwrite") {
      const { exit } = state.pending ?? {};
      state.pending = null;
      back(state);
      return { type: "save", exit: Boolean(exit), force: true };
    }
    if (choice === "cancel" || key.name === "escape") {
      state.pending = null;
      back(state);
      state.message = "Not saved";
    }
    return undefined;
  },
};

function fieldScreen(state, key, page) {
  if (moveSelection(state, key, page)) return undefined;
  if (key.name === "escape") {
    back(state);
    return undefined;
  }
  const field = fieldsFor(state)[selected(state)];
  if (!field) return undefined;
  let done = false;
  if (key.name === "left") done = changeField(field, -1);
  else if (key.name === "right") done = changeField(field, 1);
  else if (key.name === "enter") done = field.kind !== "text" && changeField(field, 1);
  else if (key.name === "backspace") done = backspaceField(field);
  else if (key.ch !== undefined) done = typeIntoField(field, key.ch);
  if (done) changed(state);
  return undefined;
}

/** Ask to save again after "the file changed on disk". `exit` is the exit wish of the first save. */
export function askOverwrite(state, exit) {
  if (state.screen === "confirm-exit") back(state);
  state.pending = { exit };
  open(state, "overwrite");
}

// Screen content.

/** `{ title, help, rows: string[], selected, notes: string[] }` for the current screen. */
export function screenView(state) {
  const [title, help] = TITLES[state.screen] ?? ["", ""];
  const view = { title, help, rows: [], selected: selected(state), notes: [] };
  const { config } = state.model;
  switch (state.screen) {
    case "main":
      view.rows = MAIN_MENU.map((item) => `${item.label.padEnd(20)} ${dimText(item.help)}`);
      break;
    case "lines":
      view.rows = config.lines.map((line, i) => {
        const on = line.filter((w) => !w.unknown && w.enabled).length;
        return `Line ${i + 1}  ${dimText(`${line.length} widget(s), ${on} on`)}`;
      });
      if (view.rows.length === 0) view.notes.push("No lines. Press a to add a line.");
      break;
    case "widgets":
      view.title = `Widgets / Line ${state.line + 1}`;
      view.rows = currentLine(state).map((w, i) => {
        const number = `${i + 1}.`.padEnd(4);
        if (w.unknown) return `?   ${number}unknown: ${w.raw.type}  ${dimText(widgetSummary(w))}`;
        const on = w.enabled ? "on " : dimText("off");
        return `${on} ${number}${widgetLabel(w.type)}  ${dimText(widgetSummary(w))}`;
      });
      if (view.rows.length === 0) view.notes.push("Empty line. Press a to add a widget.");
      break;
    case "add": {
      view.help = `Filter: ${state.filter}_`;
      view.rows = filteredWidgets(state).map(
        (w) => `${w.label.padEnd(20)} ${dimText(`${w.group.padEnd(8)} ${w.help}`)}`,
      );
      if (view.rows.length === 0) view.notes.push("No widget matches the filter.");
      break;
    }
    case "edit": {
      const widget = currentWidget(state);
      view.title = `Edit ${widgetLabel(widget?.type)}`;
      view.rows = fieldsFor(state).map((f) => `${f.label}: ${fieldText(f)}`);
      break;
    }
    case "global":
      view.rows = fieldsFor(state).map((f) => `${f.label}: ${fieldText(f)}`);
      if (config.iconMode !== "nerd")
        view.notes.push(`Icon mode "${config.iconMode}" is kept in the file, but icons are always Nerd Font icons.`);
      break;
    case "terminal":
      view.rows = fieldsFor(state).map((f) => `${f.label}: ${fieldText(f)}`);
      break;
    case "presets":
      view.rows = presetNames().map((name) => (name === config.preset ? `${name}  ${dimText("(current)")}` : name));
      break;
    case "confirm":
      view.title = "Confirm";
      view.help = state.confirm?.text ?? "";
      break;
    case "confirm-exit":
      view.rows = CONFIRM_EXIT_MENU.map((item) => item.label);
      break;
    case "overwrite":
      view.rows = OVERWRITE_MENU.map((item) => item.label);
      break;
    default:
      break;
  }
  view.hint = HINTS[state.screen] ?? "";
  return view;
}

function dimText(text) {
  return text ? `\x1b[2m${text}\x1b[22m` : "";
}
