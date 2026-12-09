// The placeholder prefixes. They are fixed: agent rules and the
// unknown-placeholder check depend on them.
export const PLACEHOLDER_PREFIX = "__SECRET_";
// The prefix of the first version. It is used only to find old placeholders and
// deny them. It is never restored.
export const LEGACY_PREFIX = "__VG_";

/** True when the text has a placeholder marker of either prefix. */
export function hasPlaceholderMarker(text) {
  const s = String(text ?? "");
  return s.includes(PLACEHOLDER_PREFIX) || s.includes(LEGACY_PREFIX);
}
