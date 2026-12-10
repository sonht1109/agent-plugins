// Git widgets. Ported from pi-footer src/widgets/git.
// `git` lists the git commands that a widget needs (see core/git.mjs).

const COUNT_OPTIONS = ["raw", "hideWhenZero", "icon", "text"];
const TEXT_OPTIONS = ["raw", "hideWhenEmpty", "icon", "text"];

function gitWidget(type, git, baseOptions, icon, fg, value, properties = []) {
  return {
    type,
    git,
    baseOptions,
    baseOptionDefaults: { text: "" },
    properties,
    icon,
    defaultStyle: { fg, bg: "default", bold: false },
    render: (d, o, put) => put(value(d.git, o)),
  };
}

function branchText(g, o) {
  if (!g.branch) return "";
  if (o.gitBranchDisplayStyle === "round-brackets") return `(${g.branch})`;
  if (o.gitBranchDisplayStyle === "custom") return `${o.surroundLeft}${g.branch}${o.surroundRight}`;
  return g.branch;
}

export const gitWidgets = [
  gitWidget("git-branch", ["status"], TEXT_OPTIONS, "\u{e725}", "magenta", branchText, [
    { id: "gitBranchDisplayStyle", kind: "choice", default: "default", choices: ["default", "round-brackets", "custom"] },
    { id: "surroundLeft", kind: "text", default: "" },
    { id: "surroundRight", kind: "text", default: "" },
  ]),
  gitWidget("git-sha", ["status"], TEXT_OPTIONS, "\u{eafc}", "brightBlack", (g) => g.sha ?? ""),
  gitWidget("git-ahead-behind", ["status"], TEXT_OPTIONS, "\u{f09bb}", "cyan", (g) =>
    g.isRepo ? `↑${g.ahead} ↓${g.behind}` : "",
  ),
  gitWidget("git-clean", ["status"], TEXT_OPTIONS, "\u{f012c}", "green", (g) =>
    g.isRepo ? (g.staged + g.unstaged + g.untracked === 0 ? "clean" : "dirty") : "",
  ),
  gitWidget("git-status", ["status"], TEXT_OPTIONS, "\u{e702}", "yellow", (g) =>
    g.isRepo ? `+${g.staged} ±${g.unstaged} ?${g.untracked}` : "",
  ),
  gitWidget("git-staged", ["status"], COUNT_OPTIONS, "+", "green", (g) => `${g.staged}`),
  gitWidget("git-unstaged", ["status"], COUNT_OPTIONS, "±", "yellow", (g) => `${g.unstaged}`),
  gitWidget("git-untracked", ["status"], COUNT_OPTIONS, "?", "red", (g) => `${g.untracked}`),
  gitWidget("git-insertions", ["diff"], COUNT_OPTIONS, "+", "green", (g) => `${g.insertions}`),
  gitWidget("git-deletions", ["diff"], COUNT_OPTIONS, "-", "red", (g) => `${g.deletions}`),
  gitWidget(
    "git-diff",
    ["diff"],
    TEXT_OPTIONS,
    "\u{e702}",
    "yellow",
    (g, o) => (o.gitDiffMode === "compact" ? `(+${g.insertions},-${g.deletions})` : `+${g.insertions}/-${g.deletions}`),
    [{ id: "gitDiffMode", kind: "choice", default: "plain", choices: ["plain", "compact"] }],
  ),
  gitWidget("git-root", ["root"], TEXT_OPTIONS, "\u{e5fb}", "cyan", (g) => g.root ?? ""),
  gitWidget("git-remote", ["remote"], TEXT_OPTIONS, "\u{f02a2}", "cyan", (g) => g.remote ?? ""),
];
