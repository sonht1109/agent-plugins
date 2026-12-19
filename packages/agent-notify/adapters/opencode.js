import { list, notification, question, text } from "../core/events.mjs";
import { notify } from "../core/telegram.mjs";

function handler(directory) {
  const sessions = new Map();
  return (event) => {
    // OpenCode 2 streams data, OpenCode 1 delivers properties via the server hook.
    const { type, data, properties } = event;
    const info = data?.form ?? data ?? properties;
    const sessionId = info?.sessionID ?? info?.info?.sessionID ?? info?.part?.sessionID ?? info?.info?.id;
    if (!sessionId) return;
    const emit = (kind, details) => {
      void notify(notification("OpenCode", kind, {
        cwd: event.location?.directory ?? directory, sessionId, ...details,
      }));
    };
    const state = sessions.get(sessionId);
    switch (type) {
      case "permission.asked":
      case "permission.updated":
        emit("permission", {
          requestId: info.id, message: info.message ?? info.action ?? info.permission ?? info.title,
        });
        break;
      case "question.asked":
        emit("question", {
          requestId: info.id,
          questions: list(info.questions).map((q) => question(q?.question, q?.options)),
        });
        break;
      case "form.created":
        emit("question", {
          requestId: info.id, message: info.title,
          questions: list(info.fields).filter((field) => field && !field.hidden)
            .map((field) => question(field.title ?? field.description ?? field.key, field.options)),
        });
        break;

      // OpenCode 2. Text.Ended carries the whole part, including streamed deltas.
      case "session.execution.started":
      case "session.step.started":
        sessions.set(sessionId, { parts: new Map() });
        break;
      case "session.text.ended":
        state?.parts.set(info.ordinal, text(info.text));
        break;
      case "session.execution.succeeded":
        sessions.delete(sessionId);
        emit("finish", { message: state && [...state.parts.values()].join("\n") });
        break;
      case "session.execution.failed":
        sessions.delete(sessionId);
        emit("failed", { message: info.error?.message });
        break;

      // OpenCode 1. Idle also fires after cancellation, failure and startup.
      // Require a completed assistant message before reporting success.
      case "message.updated": {
        const message = info.info;
        if (message?.role !== "assistant" || message.summary) {
          sessions.delete(sessionId);
          break;
        }
        const parts = state?.id === message.id ? state.parts : new Map();
        sessions.set(sessionId, { id: message.id, parts, completed: message.time?.completed, error: message.error });
        break;
      }
      case "message.part.updated": {
        const part = info.part;
        if (state && part?.messageID === state.id && part.type === "text" && !part.ignored && !part.synthetic) {
          state.parts.set(part.id, text(part.text));
        }
        break;
      }
      case "session.error":
        sessions.delete(sessionId);
        if (info.error && info.error.name !== "MessageAbortedError") {
          emit("failed", { message: info.error.data?.message ?? info.error.name });
        }
        break;
      case "session.idle":
        sessions.delete(sessionId);
        if (state?.error) {
          if (state.error.name !== "MessageAbortedError") emit("failed", { message: state.error.data?.message });
        } else if (state?.completed) {
          emit("finish", { message: [...state.parts.values()].join("\n") });
        }
        break;
      case "session.execution.interrupted":
      case "session.deleted":
        sessions.delete(sessionId);
        break;
    }
  };
}

async function server({ directory }) {
  const handle = handler(directory);
  return { event: async ({ event }) => handle(event) };
}

function setup(ctx) {
  const controller = new AbortController();
  const handle = handler(ctx.location?.directory);
  const listen = async () => {
    for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
      if (controller.signal.aborted) break;
      handle(event);
    }
  };
  void listen().catch(() => {
    // The stream closes on shutdown.
  });
  return () => controller.abort();
}

export default { id: "agent-notify", server, setup };
