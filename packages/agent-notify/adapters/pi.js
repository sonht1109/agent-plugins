import { list, notification, question, text } from "../core/events.mjs";
import { notify } from "../core/telegram.mjs";

export default function piNotify(pi) {
  let reply;
  let questions = [];
  let closed = false;

  const reset = () => {
    reply = undefined;
    questions = [];
  };
  pi.on("session_start", () => {
    closed = false;
    reset();
  });
  pi.on("session_shutdown", () => {
    closed = true;
    reset();
  });
  pi.on("agent_start", reset);
  pi.on("agent_end", (event) => {
    reply = list(event.messages).findLast((entry) => entry?.role === "assistant");
  });

  function emit(ctx, kind, details) {
    if (closed) return;
    void notify(notification("Pi", kind, {
      cwd: ctx.cwd, sessionId: ctx.sessionManager?.getSessionId?.(), ...details,
    }));
  }

  // Pi can retry after agent_end. Only the settled result is final.
  pi.on("agent_settled", (event, ctx) => {
    const last = reply;
    reset();
    if (!last || event.aborted || last.stopReason === "aborted") return;
    if (last.stopReason === "error") {
      emit(ctx, "failed", { message: last.errorMessage });
    } else {
      const message = text(last.content) || list(last.content)
        .filter((part) => part?.type === "text").map((part) => text(part.text)).join("\n");
      emit(ctx, "finish", { message });
    }
  });
  pi.on("session_compact_failed", (event, ctx) => {
    if (!event.aborted && !event.willRetry && event.errorMessage) {
      emit(ctx, "failed", { message: event.errorMessage });
    }
  });

  // rpiv publishes the questions before it opens Pi's custom prompt.
  pi.events?.on("rpiv:ask-user:prompt", (data) => {
    questions = list(data?.questions).map((q) => question(q?.question ?? q?.header, q?.options));
  });
  pi.on("ui_prompt_start", (event, ctx) => {
    const permission = event.kind === "confirm" && !questions.length;
    emit(ctx, permission ? "permission" : "question", { message: event.title, questions });
    questions = [];
  });
}
