// Labels, help text, and key hints for the config UI.
// They are in cli/ so the statusline render does not load them.

// Group, label, and help for each widget type.
const WIDGETS = {
  Model: {
    model: ["Model", "Model name"],
    provider: ["Provider", "Active model provider"],
    "model-provider": ["Model and provider", "Model name and provider"],
    "thinking-level": ["Thinking level", "Effort level"],
    "context-window": ["Context window", "Size of the context window"],
  },
  Session: {
    runtime: ["Runtime", "Project runtime and version (pi, OpenCode, Codex CLI)"],
    cwd: ["Current folder", "Full path of the current folder"],
    "cwd-basename": ["Folder name", "Last part of the current folder"],
    "session-name": ["Session name", "Name of the session"],
    "session-id": ["Session id", "Id of the session"],
    "total-time": ["Total time", "Time since the session started"],
    elapsed: ["Elapsed", "Time since the session started, short"],
    "session-start": ["Session start", "Clock time when the session started"],
    "last-activity": ["Last activity", "Clock time of the last update"],
  },
  Layout: {
    "custom-text": ["Custom text", "Your own text"],
    separator: ["Separator", "A separator in place of the global one"],
    spacer: ["Spacer", "Blank space"],
    "flex-separator": ["Flex separator", "Pushes the next widgets to the right edge"],
  },
  Tokens: {
    context: ["Context used", "Percent of the context window used"],
    "context-remaining": ["Context remaining", "Percent of the context window left"],
    "context-length": ["Context length", "Tokens in the context"],
    "context-bar": ["Context bar", "Bar of the context use"],
    cost: ["Cost", "Session cost in USD or credits"],
    "rate-limit": ["Rate limit", "Rate limit or quota use and reset time (Claude Code, Codex CLI, agy, Copilot CLI)"],
    "cache-hit-rate": ["Cache hit rate", "Percent of input read from the cache"],
    "cache-read": ["Cache read", "Tokens read from the cache"],
    "cache-write": ["Cache write", "Tokens written to the cache"],
    "input-tokens": ["Input tokens", "Input tokens in the context"],
    "output-tokens": ["Output tokens", "Output tokens in the context"],
    "total-tokens": ["Total tokens", "Input and output tokens"],
    tokens: ["Tokens", "Input and output tokens, short"],
  },
  Git: {
    "git-branch": ["Git branch", "Current branch"],
    "git-sha": ["Git SHA", "Short commit SHA"],
    "git-ahead-behind": ["Git ahead/behind", "Commits ahead and behind the upstream"],
    "git-clean": ["Git clean", "Shows when the work tree is clean"],
    "git-status": ["Git status", "Staged, unstaged, and untracked counts"],
    "git-staged": ["Git staged", "Staged file count"],
    "git-unstaged": ["Git unstaged", "Unstaged file count"],
    "git-untracked": ["Git untracked", "Untracked file count"],
    "git-insertions": ["Git insertions", "Lines added since HEAD"],
    "git-deletions": ["Git deletions", "Lines removed since HEAD"],
    "git-diff": ["Git diff", "Lines added and removed since HEAD"],
    "git-root": ["Git root", "Name of the repository folder"],
    "git-remote": ["Git remote", "URL of the origin remote"],
  },
  Claude: {
    pr: ["Pull request", "PR number and review state"],
    worktree: ["Worktree", "Worktree name"],
    "vim-mode": ["Vim mode", "NORMAL or INSERT"],
    "output-style": ["Output style", "Name of the output style"],
    "agent-name": ["Agent name", "Name of the agent"],
    "claude-version": ["CLI version", "Version reported by the current CLI"],
    "lines-changed": ["Lines changed", "Lines added and removed in the session"],
  },
  "pi and OpenCode": {
    messages: ["Message counts", "User, assistant, and tool counts"],
    "user-messages": ["User messages", "User message count"],
    "assistant-messages": ["Assistant messages", "Assistant message count"],
    "total-messages": ["Total messages", "All messages and tool results"],
    "tool-results": ["Tool results", "Tool result count"],
    compactions: ["Compactions", "Compaction count"],
    "input-speed": ["Input speed", "Input tokens each minute"],
    "output-speed": ["Output speed", "Output tokens each minute"],
    "total-speed": ["Total speed", "All tokens each minute"],
    "cost-by-provider": ["Cost by provider", "Session cost of each provider or model"],
    "active-tools": ["Active tools", "Count of active tools (pi only)"],
    "text-verbosity": ["Text verbosity", "Text verbosity of OpenAI Codex models (pi only)"],
    "external-status": ["Extension status", "A status from another pi extension (pi only)"],
    event: ["Event value", "A value from another pi extension (pi only)"],
  },
};

// Labels for legacy widgets kept for existing configs, hidden from the add list.
const LEGACY_LABELS = {
  "rate-limit-5h": "Rate limit 5h",
  "rate-limit-7d": "Rate limit 7d",
  "copilot-quota": "Copilot quota",
};

/** The widgets that the add list shows: `{ type, group, label, help }`. */
export const WIDGET_LIST = Object.entries(WIDGETS).flatMap(([group, items]) =>
  Object.entries(items).map(([type, [label, help]]) => ({ type, group, label, help })),
);

const BY_TYPE = new Map(WIDGET_LIST.map((item) => [item.type, item]));

export function widgetLabel(type) {
  return BY_TYPE.get(type)?.label ?? LEGACY_LABELS[type] ?? type;
}

const OPTION_LABELS = {
  enabled: "Enabled",
  raw: "Raw value only",
  hideWhenEmpty: "Hide when empty",
  hideWhenZero: "Hide when zero",
  icon: "Custom icon",
  text: "Text when empty",
  fg: "Foreground",
  bg: "Background",
  bold: "Bold",
  showProvider: "Show provider",
  tokenFormatStyle: "Token format",
  contextConditionalColors: "Warning and danger colors",
  contextWarningPercent: "Warning at percent",
  contextDangerPercent: "Danger at percent",
  warningFg: "Warning foreground",
  warningBg: "Warning background",
  dangerFg: "Danger foreground",
  dangerBg: "Danger background",
  cwdDisplayStyle: "Path style",
  segments: "Path segments",
  separator: "Separator",
  width: "Width",
  contextBarMode: "Bar style",
  costFormatStyle: "Cost format",
  showSubscription: "Show subscription",
  cacheHitSource: "Cache hit source",
  style: "Style",
  gitBranchDisplayStyle: "Branch style",
  surroundLeft: "Text before",
  surroundRight: "Text after",
  gitDiffMode: "Diff style",
  showReset: "Show reset time",
  showState: "Show review state",
  groupBy: "Group by",
  labelStyle: "Labels",
  maxItems: "Most items",
  displayVersion: "Show version",
  widgetId: "Widget id",
  externalStatusKey: "Status key",
  trimValue: "Remove first characters",
};

/** The label of an option. Some options have a different meaning in some widgets. */
export function optionLabel(type, id) {
  if (id === "text" && type === "custom-text") return "Text";
  if (id === "text" && type === "separator") return "Custom text";
  return OPTION_LABELS[id] ?? id;
}

const CONDITIONAL = new Set([
  "contextWarningPercent",
  "contextDangerPercent",
  "warningFg",
  "warningBg",
  "dangerFg",
  "dangerBg",
]);

/** False when the option has no effect with the other option values. */
export function optionVisible(type, id, options) {
  if (CONDITIONAL.has(id)) return options.contextConditionalColors === true;
  if (id === "surroundLeft" || id === "surroundRight") return options.gitBranchDisplayStyle === "custom";
  if (id === "text" && type === "separator") return options.separator === "custom";
  if (id === "text" && type !== "custom-text") return options.hideWhenEmpty !== true;
  return true;
}

export const GLOBAL_LABELS = {
  enabled: "Statusline enabled",
  separator: "Separator",
  separatorFg: "Separator foreground",
  separatorBg: "Separator background",
  minimalist: "Minimalist (no icons)",
  widthMode: "Terminal width",
  colorLevel: "Color level",
};

export const MAIN_MENU = [
  { id: "lines", label: "Lines", help: "Add, remove, and order lines and widgets" },
  { id: "presets", label: "Presets", help: "Start again from a preset" },
  { id: "global", label: "Global", help: "On/off, separator, minimalist mode" },
  { id: "terminal", label: "Terminal", help: "Width mode and color level" },
  { id: "save-exit", label: "Save & exit", help: "Write the config file and close" },
  { id: "discard-exit", label: "Exit without saving", help: "Close and lose the changes" },
];

export const CONFIRM_EXIT_MENU = [
  { id: "save-exit", label: "Save & exit" },
  { id: "discard-exit", label: "Exit without saving" },
  { id: "back", label: "Back" },
];

export const OVERWRITE_MENU = [
  { id: "overwrite", label: "Overwrite" },
  { id: "cancel", label: "Cancel" },
];

export const TITLES = {
  main: ["Main menu", "Choose what to change"],
  lines: ["Lines", "Each line is one row of the statusline"],
  widgets: ["Widgets", "The widgets of one line, from left to right"],
  add: ["Add widget", "Type to filter"],
  edit: ["Edit widget", "Change the options"],
  presets: ["Presets", "The preview shows the selected preset"],
  global: ["Global", "Settings for all lines"],
  terminal: ["Terminal", "Width and colors"],
  "confirm-exit": ["Unsaved changes", "Choose how to close"],
  overwrite: ["The file changed on disk", "Another program changed the config file after it was loaded"],
};

export const HINTS = {
  main: "↑/↓ select • enter open • ctrl+s save • esc exit",
  lines: "↑/↓ select • enter open • a add • w/s move • d delete • esc back",
  widgets: "↑/↓ select • enter edit • space on/off • a add • c clone • w/s move • d delete • r raw • esc back",
  add: "type to filter • ↑/↓ select • enter add • backspace delete • esc back",
  edit: "↑/↓ option • ←/→ change • type text or digits • backspace delete • esc back",
  presets: "↑/↓ select • enter apply • esc back",
  global: "↑/↓ option • ←/→ change • type digits for ANSI 256 • esc back",
  terminal: "↑/↓ option • ←/→ change • esc back",
  "confirm-exit": "↑/↓ select • enter confirm • s save • x discard • esc back",
  overwrite: "↑/↓ select • enter confirm • esc cancel",
  confirm: "y yes • n or esc no",
};

export const NOT_A_TTY = (file) =>
  [
    "agent-statusline config needs an interactive terminal.",
    "Run it in a terminal, not with ! in Claude Code.",
    `Other ways: agent-statusline init --preset <name>, or edit ${file}.`,
  ].join("\n");

export const BAD_FILE_HINTS = [
  "Fix the file, or check it with: agent-statusline doctor",
  "To start again from a preset: agent-statusline init --force",
];

export const MIN_COLUMNS = 60;
export const MIN_ROWS = 15;
