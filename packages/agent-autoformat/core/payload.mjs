// Normalizes the hook payloads of all supported tools into one event shape.
// Claude Code, Codex, Copilot, agy, OpenCode, and Pi each name a few fields differently.

const PATCH_HEADER = /^\*\*\* (?:Add File|Update File|Move to): (.+)$/gm;
const PATH_KEYS = [
  "file_path",
  "filePath",
  "path",
  "Path",
  "absolute_path",
  "AbsolutePath",
  "target_file",
  "TargetFile",
  "notebook_path",
  "file",
];
const PATH_LIST_KEYS = ["files", "paths", "filePaths", "file_paths"];
const PATCH_KEYS = ["command", "patchText", "patch", "input", "text"];
const EDIT_TOOL =
  /edit|write|patch|create|insert|replace|delete|rename|move|multi/i;
const GIT_COMMIT = /\bgit\b[^|;&\n]*\scommit\b/;

/** Parses a JSON string or returns the object. Returns null for other values. */
export function parseObject(value) {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  return null;
}

/** True when the tool can change a file. Unknown or missing names pass. */
export function isEditTool(name) {
  return !name || EDIT_TOOL.test(String(name));
}

/** The tool input of Claude Code, Copilot CLI, VS Code Copilot, agy, or Codex. */
export function toolInputOf(raw) {
  if (raw?.tool_input !== undefined) return raw.tool_input;
  if (raw?.toolCall?.args !== undefined) return raw.toolCall.args;
  const args = raw?.toolArgs ?? raw?.toolInput ?? raw?.input;
  return typeof args === "string" ? (parseObject(args) ?? args) : args;
}

function patchFiles(text) {
  return [...text.matchAll(PATCH_HEADER)].map((match) => match[1].trim());
}

/** The file paths that an edit tool input names. */
export function editedFiles(input) {
  const args = parseObject(input) ?? input ?? {};
  if (typeof args !== "object") return [];
  const files = [];
  for (const key of PATH_KEYS) {
    if (typeof args[key] === "string" && args[key]) files.push(args[key]);
  }
  for (const key of PATH_LIST_KEYS) {
    if (!Array.isArray(args[key])) continue;
    for (const value of args[key])
      if (typeof value === "string" && value) files.push(value);
  }
  // For example multi_replace_string_in_file: { replacements: [{ filePath }] }.
  if (Array.isArray(args.replacements)) {
    for (const item of args.replacements) {
      for (const key of PATH_KEYS) {
        if (typeof item?.[key] === "string" && item[key]) files.push(item[key]);
      }
    }
  }
  // apply_patch carries the patch body in command or patchText.
  for (const key of PATCH_KEYS) {
    if (typeof args[key] === "string" && args[key].includes("*** ")) {
      files.push(...patchFiles(args[key]));
    }
  }
  return [...new Set(files)];
}

export function isCommitCommand(command) {
  return GIT_COMMIT.test(String(command ?? ""));
}

const firstString = (...values) =>
  values.find((value) => typeof value === "string" && value) ?? "";

/**
 * Normalizes a raw hook payload into one event shape.
 * @param {unknown} raw
 * @param {{ eventName?: string }} [options]
 */
export function normalizeEvent(raw, { eventName } = {}) {
  const data = parseObject(raw) ?? {};
  const input = toolInputOf(data) ?? {};
  const args = parseObject(input) ?? (typeof input === "object" ? input : {});
  const sessionId = firstString(
    data.session_id,
    data.sessionId,
    data.sessionID,
    data.conversationId,
    data.rootConversationId,
  );
  const conversation = firstString(data.conversationId);
  const root = firstString(data.rootConversationId);
  const agentId = firstString(
    data.agent_id,
    data.agentId,
    conversation && root && conversation !== root ? conversation : "",
  );
  const name = firstString(
    eventName,
    data.hook_event_name,
    data.hookEventName,
    data.eventName,
    data.event,
  );
  const cwd = firstString(data.cwd, args.Cwd, args.cwd) || process.cwd();
  return {
    session_id: sessionId || "unknown",
    agent_id: agentId,
    hook_event_name: name,
    cwd,
    tool_name: firstString(
      data.tool_name,
      data.toolName,
      data.toolCall?.name,
      args.name,
    ),
    tool_input: args,
    command: firstString(args.command, args.CommandLine, args.cmd),
  };
}
