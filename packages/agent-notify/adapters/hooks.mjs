import { list, notification, question, text } from "../core/events.mjs";
import { agyReply, codexNeedsUser, copilotReply } from "./transcript.mjs";

const codexQuestions = ["request_user_input", "request_user_input_async", "AskUserQuestion"];
const claudeQuestions = ["AskUserQuestion"];

// Each entry declares only the events installed for that host. Copilot
// camelCase payloads need the event name supplied by the command itself.
export const hooks = {
  claude: { Stop: "", StopFailure: "", Notification: "permission_prompt", PreToolUse: "AskUserQuestion" },
  codex: { Stop: "", PostModelRequest: "", PermissionRequest: "", PreToolUse: codexQuestions.join("|") },
  copilot: { agentStop: "", errorOccurred: "", notification: "permission_prompt", preToolUse: "ask_user" },
  agy: { Stop: "", PreToolUse: "ask_question" },
};

function questions(input) {
  return list(input?.questions).map((q) => question(q?.question ?? q?.title, q?.options));
}

function toolHook(source, event, data, names) {
  const { cwd, session_id: sessionId, tool_use_id: requestId, tool_name: tool, tool_input: input } = data;
  const context = { cwd, sessionId, requestId };
  if (event === "Stop") {
    return notification(source, "finish", { ...context, message: data.last_assistant_message });
  }
  if (event === "PreToolUse" && names.includes(tool)) {
    return notification(source, "question", { ...context, questions: questions(input) });
  }
}

function claude(event, data) {
  if (event === "Notification" && data.notification_type === "permission_prompt") {
    return notification("Claude Code", "permission", {
      cwd: data.cwd, sessionId: data.session_id, message: data.message,
    });
  }
  if (event === "StopFailure") {
    return notification("Claude Code", "failed", {
      cwd: data.cwd, sessionId: data.session_id, message: text(data.error_details) || data.error,
    });
  }
  return toolHook("Claude Code", event, data, claudeQuestions);
}

function codex(event, data) {
  if (event === "PermissionRequest") {
    if (!text(data.tool_name) || codexQuestions.includes(data.tool_name) || !codexNeedsUser(data)) return;
    const message = [data.tool_name, text(data.tool_input?.description)].filter(Boolean).join(" — ");
    return notification("Codex", "permission", {
      cwd: data.cwd, sessionId: data.session_id, requestId: data.tool_use_id, message,
    });
  }
  if (event === "PostModelRequest" && data.status === "failed" && !data.agent_id) {
    return notification("Codex", "failed", {
      cwd: data.cwd, sessionId: data.session_id, message: data.error,
    });
  }
  return toolHook("Codex", event, data, codexQuestions);
}

function parseObject(value) {
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return; }
  }
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
}

function choiceLabel(item) {
  if (item && typeof item === "object") {
    const label = item.title ?? item.label ?? item.const;
    return label === null || label === undefined ? "" : String(label);
  }
  return item === null || item === undefined ? "" : String(item);
}

function schemaChoices(field) {
  const source = field?.oneOf ?? field?.anyOf ?? field?.enum ??
    field?.items?.oneOf ?? field?.items?.anyOf ?? field?.items?.enum;
  if (Array.isArray(source)) {
    const names = Array.isArray(field?.enumNames) ? field.enumNames :
      Array.isArray(field?.items?.enumNames) ? field.items.enumNames : null;
    return source.map((item, i) => text(names?.[i]) || choiceLabel(item));
  }
  return field?.type === "boolean" ? ["Yes", "No"] : [];
}

function copilotAsk(raw) {
  const args = parseObject(raw);
  if (!args) return {};
  const prompts = [];
  if (text(args.question)) prompts.push(question(args.question, args.choices));
  const properties = parseObject(args.requestedSchema?.properties);
  if (properties) {
    for (const [key, field] of Object.entries(properties)) {
      const schema = parseObject(field);
      if (!schema) continue;
      const title = text(schema.title);
      const description = text(schema.description);
      const prompt = title && description && title !== description ? `${title} — ${description}` :
        title || description || key;
      prompts.push(question(prompt, schemaChoices(schema)));
    }
  }
  return { message: text(args.message), questions: prompts };
}

function copilot(event, data) {
  const subagent = Boolean(data.agentId || data.parentAgentId || data.agent_id || data.parent_agent_id);
  const context = { cwd: data.cwd, sessionId: data.sessionId };
  const make = (kind, details) => notification("Copilot", kind, { ...context, ...details });
  if (event === "agentStop" && data.stopReason === "end_turn" && !subagent) {
    return make("finish", { message: copilotReply(data.transcriptPath) });
  }
  if (event === "errorOccurred" && !subagent && !data.recoverable && data.error && data.error.name !== "AbortError") {
    return make("failed", { message: data.error.message });
  }
  // permissionRequest fires even for auto-approved calls. Only notify on the actual prompt.
  if (event === "notification" && (data.notificationType ?? data.notification_type) === "permission_prompt") {
    return make("permission", { message: data.message });
  }
  if (event === "preToolUse" && data.toolName === "ask_user") {
    return make("question", { requestId: data.toolCallId, ...copilotAsk(data.toolArgs) });
  }
}

function agy(event, data) {
  const { conversationId: sessionId, toolCall, terminationReason: reason } = data;
  const make = (kind, details) => notification("Antigravity", kind, {
    cwd: data.cwd || data.workspacePaths?.[0], sessionId, requestId: toolCall?.id, ...details,
  });
  if (event === "PreToolUse") {
    if (toolCall?.name === "ask_question") return make("question", { questions: questions(toolCall.args) });
  }
  if (event !== "Stop" || (data.rootConversationId && data.rootConversationId !== sessionId)) return;
  if (["ERROR", "MAX_INVOCATIONS", "MAX_FORCED_INVOCATIONS", "MAX_TOKEN_BUDGET_EXCEEDED"].includes(reason)) {
    return make("failed", { message: text(data.error) || reason });
  }
  if (data.fullyIdle === false || !["NO_TOOL_CALL", "TERMINAL_STEP_TYPE", "INJECTED_RESPONSE"].includes(reason)) return;
  return make("finish", { message: agyReply(data.transcriptPath) });
}

const adapters = { claude, codex, copilot, agy };

export function fromHook(tool, event, data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return;
  if (!Object.hasOwn(hooks, tool) || !Object.hasOwn(hooks[tool], event)) return;
  const name = data.hook_event_name ?? data.hookEventName;
  if (name && tool !== "copilot" && name !== event) return;
  return adapters[tool](event, data);
}
