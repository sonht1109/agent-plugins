import { claudeWidgets } from "./claude.mjs";
import { copilotWidgets } from "./copilot.mjs";
import { coreWidgets } from "./core.mjs";
import { gitWidgets } from "./git.mjs";
import { layoutWidgets } from "./layout.mjs";
import { rateLimitWidgets } from "./rate-limit.mjs";
import { sessionWidgets } from "./session.mjs";
import { tokenWidgets } from "./tokens.mjs";

const SPECS = new Map(
  [
    ...coreWidgets,
    ...layoutWidgets,
    ...tokenWidgets,
    ...gitWidgets,
    ...rateLimitWidgets,
    ...claudeWidgets,
    ...copilotWidgets,
    ...sessionWidgets,
  ].map((spec) => [spec.type, spec]),
);

/** The widget spec for a type, or undefined for an unknown type. */
export function widgetSpec(type) {
  return SPECS.get(type);
}

export function widgetTypes() {
  return [...SPECS.keys()];
}
