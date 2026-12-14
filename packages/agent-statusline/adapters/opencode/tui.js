// OpenCode 2 TUI plugin: show agent-statusline under the prompt.
// By default it replaces the prompt footer slot and shows a live OpenCode status row (loading
// spinner, interrupt hint, subagents/scripts/shells, shell mode) above the statusline when active.
// The plugin options can change the place or hide the OpenCode status row:
// { "placement": "replace" | "before" | "after" | "prepend" | "append", "target": "<slot path>", "showStatus": true | false }.
// For example, { "placement": "append", "target": "session.composer.top" } keeps the built-in footer.
// Plain JS: OpenCode does not compile JSX in .js files, so the nodes are made with createElement.
import { createElement, insert, insertNode, setProp } from "@opentui/solid";
import { ansiSegments } from "../../core/ansi.mjs";
import { createLiveStatusline } from "../../core/live.mjs";
import { buildOpencodeData, readOpencodeStatus } from "../../core/sources/opencode.mjs";

const PLACEMENTS = ["replace", "before", "after", "prepend", "append"];
// Time widgets change each second, and git data comes in the background.
const TICK_MS = 1000;
const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const SPINNER_INTERVAL_MS = 80;

// `defaultFg` is the theme text color. Without it, text with the default color is white on any theme.
function span(part, defaultFg) {
  const node = createElement("span");
  const style = {};
  const fg = part.fg ?? defaultFg;
  if (fg) style.fg = fg;
  if (part.bg) style.bg = part.bg;
  if (part.bold) style.bold = true;
  setProp(node, "style", style);
  insert(node, part.text);
  return node;
}

function textLine(line, ctx) {
  const node = createElement("text");
  setProp(node, "wrapMode", "none");
  setProp(node, "flexShrink", 0);
  const mode = ctx.themeMode === "light" ? "light" : "dark";
  const defaultFg = ctx.theme?.text?.base;
  for (const part of ansiSegments(line, mode)) insertNode(node, span(part, defaultFg));
  return node;
}

function styledText(parts) {
  const node = createElement("text");
  setProp(node, "wrapMode", "none");
  setProp(node, "flexShrink", 0);
  for (const part of parts) {
    if (!part.text) continue;
    insertNode(node, span(part, undefined));
  }
  return node;
}

function spinnerNode(ctx) {
  const color = ctx.theme?.hue?.accent?.[500] ?? ctx.theme?.text?.action?.primary?.base ?? ctx.theme?.text?.base;
  try {
    const node = createElement("spinner");
    setProp(node, "frames", SPINNER_FRAMES);
    setProp(node, "interval", SPINNER_INTERVAL_MS);
    if (color) setProp(node, "color", color);
    return node;
  } catch {
    return styledText([{ text: "⋯", fg: color }]);
  }
}

function runningNode(ctx) {
  const base = ctx.theme?.text?.base;
  const muted = ctx.theme?.text?.muted;
  const box = createElement("box");
  setProp(box, "flexDirection", "row");
  setProp(box, "gap", 1);
  setProp(box, "flexShrink", 0);
  insertNode(box, spinnerNode(ctx));
  insertNode(
    box,
    styledText([
      { text: "esc ", fg: base },
      { text: "interrupt", fg: muted },
    ]),
  );
  return box;
}

function rightStatusNode(status, ctx) {
  const base = ctx.theme?.text?.base;
  const muted = ctx.theme?.text?.muted;
  if (status.shellMode) {
    return styledText([
      { text: "esc ", fg: base },
      { text: "exit shell mode", fg: muted },
    ]);
  }
  if (!status.backgroundLabel) return null;
  const box = createElement("box");
  setProp(box, "flexShrink", 0);
  setProp(box, "onMouseUp", () => {
    try {
      ctx.keymap?.dispatch?.("session.child.first", status.defaultChildTab);
    } catch {
      // Ignore if the keymap API changes.
    }
  });
  const parts = [];
  if (status.childShortcut) parts.push({ text: `${status.childShortcut} `, fg: base });
  parts.push({ text: status.backgroundLabel, fg: muted });
  insertNode(box, styledText(parts));
  return box;
}

function statusRowNode(ctx, input) {
  const status = readOpencodeStatus({ ctx, sessionID: input?.sessionID, mode: input?.mode });
  if (!status.visible) return null;

  const row = createElement("box");
  setProp(row, "flexDirection", "row");
  setProp(row, "justifyContent", "space-between");
  setProp(row, "width", "100%");
  setProp(row, "gap", 2);
  setProp(row, "flexShrink", 0);

  if (status.running) {
    insertNode(row, runningNode(ctx));
  } else {
    const spacer = createElement("box");
    setProp(spacer, "flexGrow", 1);
    insertNode(row, spacer);
  }

  const right = rightStatusNode(status, ctx);
  if (right) insertNode(row, right);
  return row;
}

export default {
  id: "agent-statusline",
  setup(ctx) {
    const [tick, setTick] = ctx.storage.memory("agent-statusline.tick", { initial: { n: 0 } });
    const redraw = () =>
      setTick((draft) => {
        draft.n += 1;
      });
    const live = createLiveStatusline({ onUpdate: redraw });
    const timer = setInterval(redraw, TICK_MS);
    timer.unref?.();

    const options = ctx.options ?? {};
    const placement = PLACEMENTS.includes(options.placement) ? options.placement : "replace";
    const target = typeof options.target === "string" && options.target ? options.target : "prompt.footer";
    const showStatus =
      typeof options.showStatus === "boolean" ? options.showStatus : placement === "replace" && target === "prompt.footer";

    const release = ctx.ui.slot({
      [placement]: target,
      render(input) {
        const box = createElement("box");
        setProp(box, "flexDirection", "column");
        setProp(box, "width", "100%");
        setProp(box, "flexShrink", 0);

        const linesBox = createElement("box");
        setProp(linesBox, "flexDirection", "column");
        setProp(linesBox, "width", "100%");
        setProp(linesBox, "flexShrink", 0);
        insert(linesBox, () => {
          void tick.n;
          const data = buildOpencodeData({ ctx, sessionID: input?.sessionID });
          const width = ctx.renderer?.width;
          return live.render(data, { width }).map((line) => textLine(line, ctx));
        });
        insertNode(box, linesBox);

        if (showStatus) {
          insert(box, () => statusRowNode(ctx, input), linesBox);
        }
        return box;
      },
    });

    return () => {
      clearInterval(timer);
      if (typeof release === "function") release();
    };
  },
};
