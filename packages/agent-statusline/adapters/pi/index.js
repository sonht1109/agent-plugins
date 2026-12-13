// Pi extension: show agent-statusline as the pi footer.
// It replaces the built-in footer, as pi-footer does. Install only one of the two.
import { cutLine } from "../../core/colors.mjs";
import { createLiveStatusline } from "../../core/live.mjs";
import { buildPiData } from "../../core/sources/pi.mjs";

// Other extensions set an "event" widget value with this event. The name is the pi-footer name,
// so extensions that update pi-footer widgets also update ours.
const UPDATE_EVENT = "pi-footer:update-widget";

export default function agentStatusline(pi) {
  let requestRender = () => {};
  const live = createLiveStatusline({ onUpdate: () => requestRender() });
  const extras = { eventValues: new Map(), textVerbosity: undefined };

  pi.events?.on?.(UPDATE_EVENT, (payload) => {
    const id = payload?.widgetId;
    if (typeof id !== "string" || !id) return;
    if (payload.value === null) extras.eventValues.delete(id);
    else if (typeof payload.value === "string") extras.eventValues.set(id, payload.value);
    else return;
    requestRender();
  });

  // pi has no API for the text verbosity. The request payload has it.
  pi.on("before_provider_request", (event) => {
    const value = event?.payload?.text?.verbosity;
    if (typeof value === "string") extras.textVerbosity = value;
  });

  function apply(ctx) {
    if (!ctx.hasUI) return;
    if (!live.enabled()) {
      ctx.ui.setFooter(undefined);
      return;
    }
    ctx.ui.setFooter((tui, theme, footerData) => {
      requestRender = () => tui.requestRender();
      let unsubscribe;
      try {
        unsubscribe = footerData?.onBranchChange?.(() => tui.requestRender());
      } catch {
        // The git widgets then update on the next render.
      }
      const themeFg = (name, text) => theme.fg(name, text);
      return {
        dispose() {
          unsubscribe?.();
          requestRender = () => {};
        },
        invalidate() {},
        render(width) {
          const data = buildPiData({ ctx, pi, footerData, extras });
          return live.render(data, { width, themeFg }).map((line) => cutLine(line, width));
        },
      };
    });
  }

  pi.on("session_start", (_event, ctx) => apply(ctx));
  pi.on("session_shutdown", (_event, ctx) => {
    if (ctx.hasUI) ctx.ui.setFooter(undefined);
  });
}
