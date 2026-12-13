// OpenCode 2 TUI plugin: show agent-statusline under the prompt.
// By default it replaces the prompt footer slot. The plugin options can change the place:
// { "placement": "replace" | "before" | "after" | "prepend" | "append", "target": "<slot path>" }.
// For example, { "placement": "append", "target": "session.composer.top" } keeps the built-in footer.
// Plain JS: OpenCode does not compile JSX in .js files, so the nodes are made with createElement.
import { createElement, insert, insertNode, setProp } from "@opentui/solid";
import { ansiSegments } from "../../core/ansi.mjs";
import { createLiveStatusline } from "../../core/live.mjs";
import { buildOpencodeData } from "../../core/sources/opencode.mjs";

const PLACEMENTS = ["replace", "before", "after", "prepend", "append"];
// Time widgets change each second, and git data comes in the background.
const TICK_MS = 1000;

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

    const release = ctx.ui.slot({
      [placement]: target,
      render(input) {
        const box = createElement("box");
        setProp(box, "flexDirection", "column");
        setProp(box, "width", "100%");
        setProp(box, "flexShrink", 0);
        insert(box, () => {
          void tick.n;
          const data = buildOpencodeData({ ctx, sessionID: input?.sessionID });
          const width = ctx.renderer?.width;
          return live.render(data, { width }).map((line) => textLine(line, ctx));
        });
        return box;
      },
    });

    return () => {
      clearInterval(timer);
      if (typeof release === "function") release();
    };
  },
};
