import { claudeWidgets } from "./claude.mjs";
import { coreWidgets, noDataWidgets } from "./core.mjs";
import { gitWidgets } from "./git.mjs";
import { layoutWidgets } from "./layout.mjs";
import { tokenWidgets } from "./tokens.mjs";

const SPECS = new Map(
  [...coreWidgets, ...layoutWidgets, ...tokenWidgets, ...gitWidgets, ...claudeWidgets, ...noDataWidgets].map(
    (spec) => [spec.type, spec],
  ),
);

/** The widget spec for a type, or undefined for an unknown type. */
export function widgetSpec(type) {
  return SPECS.get(type);
}

export function widgetTypes() {
  return [...SPECS.keys()];
}
