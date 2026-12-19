export const kinds = ["finish", "permission", "question", "failed"];

export const text = (value) => typeof value === "string" ? value.trim() : "";
export const list = (value) => Array.isArray(value) ? value : [];

// Keep prompts structured. Rendering is the only place that flattens choices.
export function question(prompt, choices) {
  return {
    prompt: text(prompt),
    choices: list(choices).map((choice) => text(choice?.label ?? choice)).filter(Boolean),
  };
}

export function notification(source, kind, { cwd, sessionId, requestId, message, questions } = {}) {
  if (!kinds.includes(kind)) return;
  return {
    source, kind, cwd: text(cwd), sessionId: text(sessionId), requestId: text(requestId),
    message: text(message), questions: list(questions).filter((q) => q?.prompt),
  };
}
