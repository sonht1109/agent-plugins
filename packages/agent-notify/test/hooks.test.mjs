import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fromHook, hooks } from "../adapters/hooks.mjs";
import { render } from "../core/format.mjs";

const dir = mkdtempSync(join(tmpdir(), "notify-hooks-"));
const choices = [{ label: "One" }, { label: "Two" }];
const questions = [{ question: "Which?", options: choices }];
const checkQuestion = (notice) => {
  assert.equal(notice.kind, "question");
  assert.deepEqual(notice.questions, [{ prompt: "Which?", choices: ["One", "Two"] }]);
  assert.match(render(notice).text, /Which\?\n• One\n• Two/);
};

for (const tool of Object.keys(hooks)) {
  test(`${tool} includes the hostname with or without a working directory`, () => {
    const stop = (cwd) => fromHook(tool, tool === "copilot" ? "agentStop" : "Stop", {
      cwd, stopReason: "end_turn", terminationReason: "NO_TOOL_CALL",
    });
    for (const cwd of ["/tmp/my project", "subfolder"]) {
      assert.ok(render(stop(cwd)).text.endsWith(` · ${hostname()}\n\n${resolve(cwd)}`));
    }
    const result = render(stop(undefined));
    assert.ok(result.text.endsWith(` · ${hostname()}`));
    assert.ok(!result.entities.some((span) => span.type === "blockquote"));
    const event = stop("subfolder");
    const custom = render(event, { format: "{icon} {source}\n**{cwd}**", icons: { finish: "🎉" } });
    assert.equal(custom.text, `🎉 ${event.source}\n${resolve("subfolder")}`);
    assert.deepEqual(custom.entities.map((e) => e.type), ["bold"]);
  });

  test(`${tool} ignores session closure, interrupts and missing input`, () => {
    for (const event of ["SessionEnd", "sessionEnd", "Interrupt", "SubagentStop"]) {
      assert.equal(fromHook(tool, event, { reason: "quit" }), undefined);
    }
    for (const event of Object.keys(hooks[tool])) assert.equal(fromHook(tool, event, null), undefined);
  });
}

test("Claude completion, permissions, questions and API failures", () => {
  const claude = (event, data) => fromHook("claude", event, { hook_event_name: event, ...data });
  assert.equal(claude("Stop", { last_assistant_message: "Answer" }).message, "Answer");
  const request = { tool_name: "AskUserQuestion", tool_input: { questions }, tool_use_id: "id" };
  checkQuestion(claude("PreToolUse", request));
  assert.equal(claude("PermissionRequest", request), undefined);
  assert.equal(claude("PermissionRequest", { tool_name: "Bash", permission_mode: "auto" }), undefined);
  assert.equal(claude("PermissionRequest", { tool_name: "Bash" }), undefined);
  assert.equal(claude("Notification", { notification_type: "idle_prompt" }), undefined);
  const permission = claude("Notification", { notification_type: "permission_prompt", message: "Allow build?" });
  assert.equal(permission.kind, "permission");
  assert.equal(permission.message, "Allow build?");
  assert.equal(claude("StopFailure", { error: "api_error" }).kind, "failed");
  assert.equal(claude("StopFailure", { error_details: "Quota" }).message, "Quota");
  assert.equal(fromHook("claude", "Stop", { hook_event_name: "SessionEnd" }), undefined);
});

test("Codex only alerts for user-reviewed permission requests in the current turn", () => {
  const file = join(dir, "rollout.jsonl");
  const data = {
    tool_name: "Bash", tool_input: { description: "Build", command: "private" },
    permission_mode: "default", turn_id: "now", transcript_path: file,
  };
  const request = (extra) => fromHook("codex", "PermissionRequest", { ...data, ...extra });
  const turn = (reviewer, policy = "on-request") => JSON.stringify({
    type: "turn_context", payload: { turn_id: "now", approvals_reviewer: reviewer, approval_policy: policy },
  });
  assert.equal(request(), undefined);
  for (const contents of ["", "broken", turn(undefined), turn("auto_review"), turn("user", "never"),
    [turn("user"), turn("auto_review")].join("\n")]) {
    writeFileSync(file, contents);
    assert.equal(request(), undefined);
  }
  const question = fromHook("codex", "PreToolUse", {
    ...data, tool_name: "request_user_input_async", tool_input: { questions },
  });
  checkQuestion(question);
  writeFileSync(file, [turn("user"), JSON.stringify({ type: "response_item" })].join("\n"));
  assert.equal(request().kind, "permission");
  assert.equal(request().message, "Bash — Build");
  assert.equal(request({ turn_id: "next" }), undefined);
  assert.equal(request({ tool_name: "request_user_input" }), undefined);
  for (const permission_mode of ["dontAsk", "bypassPermissions", "auto"]) {
    assert.equal(request({ permission_mode }), undefined);
  }
});

test("Codex sync and async questions, completion, and failed requests only", () => {
  const codex = (event, data) => fromHook("codex", event, data);
  checkQuestion(codex("PreToolUse", { tool_name: "request_user_input", tool_input: { questions } }));
  checkQuestion(codex("PreToolUse", {
    tool_name: "request_user_input_async", tool_input: { questions: [{ title: "Which?", options: ["One", "Two"] }] },
  }));
  assert.equal(codex("PreToolUse", { tool_name: "Bash" }), undefined);
  assert.equal(codex("PermissionRequest", { tool_name: "apply_patch" }), undefined);
  assert.equal(codex("Stop", { last_assistant_message: "OK" }).message, "OK");
  assert.equal(codex("Stop", { last_assistant_message: null }).message, "");
  for (const status of ["completed", "cancelled", undefined]) {
    assert.equal(codex("PostModelRequest", { status }), undefined);
  }
  assert.equal(codex("PostModelRequest", { status: "failed", error: "Timeout" }).message, "Timeout");
});

test("Copilot asks, prompts, failures and the last main assistant message", () => {
  const copilot = (event, data) => fromHook("copilot", event, data);
  const args = { question: "Which?", choices: ["One", "Two"] };
  for (const toolArgs of [args, JSON.stringify(args)]) {
    checkQuestion(copilot("preToolUse", { toolName: "ask_user", toolArgs }));
  }
  const form = {
    message: "Pick options",
    requestedSchema: {
      properties: {
        color: { type: "string", title: "Color", enum: ["Red", "Blue"] },
        mode: { type: "string", title: "Mode", oneOf: [{ const: "fast", title: "Fast" }, { const: "safe", title: "Safe" }] },
        targets: { type: "array", title: "Targets", items: { anyOf: [{ const: "web", title: "Web" }, { const: "ios", title: "iOS" }] } },
        ok: { type: "boolean", title: "Continue?" },
        note: { type: "string", title: "Note", description: "Optional" },
      },
    },
  };
  const asked = copilot("preToolUse", { toolName: "ask_user", toolArgs: JSON.stringify(form) });
  assert.equal(asked.kind, "question");
  assert.equal(asked.message, "Pick options");
  assert.deepEqual(asked.questions, [
    { prompt: "Color", choices: ["Red", "Blue"] },
    { prompt: "Mode", choices: ["Fast", "Safe"] },
    { prompt: "Targets", choices: ["Web", "iOS"] },
    { prompt: "Continue?", choices: ["Yes", "No"] },
    { prompt: "Note — Optional", choices: [] },
  ]);
  assert.equal(copilot("preToolUse", { toolName: "ask_user", toolArgs: "{bad" }).kind, "question");
  assert.equal(copilot("notification", { notificationType: "agent_idle" }), undefined);
  assert.equal(copilot("notification", { notification_type: "agent_idle" }), undefined);
  assert.equal(copilot("permissionRequest", { toolName: "bash" }), undefined);
  assert.equal(copilot("notification", { notificationType: "permission_prompt", message: "Run cmd" }).message, "Run cmd");
  assert.equal(copilot("notification", { notification_type: "permission_prompt" }).kind, "permission");
  const error = { message: "failure" };
  assert.equal(copilot("errorOccurred", { error, recoverable: true }), undefined);
  assert.equal(copilot("errorOccurred", { error, recoverable: false, agentId: "sub" }), undefined);
  assert.equal(copilot("errorOccurred", { error, recoverable: false }).kind, "failed");
  const stop = { stopReason: "end_turn", transcriptPath: join(dir, "events.jsonl") };
  const row = { type: "assistant.message", data: { content: "OK", reasoningText: "private" } };
  writeFileSync(stop.transcriptPath, [row, { ...row, agentId: "sub", data: { content: "child" } }]
    .map((item) => JSON.stringify(item)).join("\n"));
  assert.equal(copilot("agentStop", stop).message, "OK");
  assert.equal(copilot("agentStop", { ...stop, agentId: "sub", parentAgentId: "main" }), undefined);
  writeFileSync(stop.transcriptPath, [
    { type: "assistant.turn_start" },
    { type: "assistant.message", data: { content: "Earlier" } },
    { type: "assistant.turn_start" },
    { type: "assistant.message", data: { content: "" } },
    { type: "session.task_complete", data: { summary: "Done in autopilot" } },
  ].map((item) => JSON.stringify(item)).join("\n"));
  assert.equal(copilot("agentStop", stop).message, "Done in autopilot");
  writeFileSync(stop.transcriptPath, [
    { type: "assistant.turn_start" },
    { type: "assistant.message", data: { content: "Short note" } },
    { type: "session.task_complete", data: { summary: "Full summary" } },
  ].map((item) => JSON.stringify(item)).join("\n"));
  assert.equal(copilot("agentStop", stop).message, "Short note\n\nFull summary");
  writeFileSync(stop.transcriptPath, [
    { type: "assistant.turn_start" },
    { type: "assistant.message", data: { content: "Same" } },
    { type: "session.task_complete", data: { summary: "Same" } },
  ].map((item) => JSON.stringify(item)).join("\n"));
  assert.equal(copilot("agentStop", stop).message, "Same");
  writeFileSync(stop.transcriptPath, [
    { type: "assistant.turn_start" },
    { type: "assistant.message", data: { content: "", toolRequests: [{ name: "task_complete", arguments: { summary: "Tool summary" } }] } },
  ].map((item) => JSON.stringify(item)).join("\n"));
  assert.equal(copilot("agentStop", stop).message, "Tool summary");
  writeFileSync(stop.transcriptPath, JSON.stringify(row) + '\n{"type":"user.message"}');
  assert.equal(copilot("agentStop", stop).message, "");
  assert.equal(copilot("agentStop", { stopReason: "quit" }), undefined);
});

test("agy handles idle top-level stops and errors but never infers a prompt from sandbox flags", () => {
  const stop = (terminationReason, extra) => fromHook("agy", "Stop", { terminationReason, ...extra });
  const pre = (name, args) => fromHook("agy", "PreToolUse", { toolCall: { name, args } });
  assert.equal(pre("run_command", {}), undefined);
  assert.equal(pre("run_command", { BypassSandbox: true }), undefined);
  checkQuestion(pre("ask_question", { questions }));
  assert.equal(stop("USER_CANCELED"), undefined);
  assert.equal(stop("NO_TOOL_CALL", { fullyIdle: false }), undefined);
  assert.equal(stop("NO_TOOL_CALL", { rootConversationId: "root", conversationId: "sub" }), undefined);
  assert.equal(stop("ERROR", { error: "failed" }).kind, "failed");
  for (const name of ["transcript.jsonl", "transcript_full.jsonl"]) {
    const transcriptPath = join(dir, name);
    writeFileSync(transcriptPath, [
      JSON.stringify({ type: "PLANNER_RESPONSE", content: "OK", thinking: "private" }),
      JSON.stringify({ type: "PLANNER_RESPONSE", tool_calls: [{ name: "run_command" }] }),
    ].join("\n"));
    assert.equal(stop("NO_TOOL_CALL", { transcriptPath, fullyIdle: true }).message, "OK");
  }
  const transcriptPath = join(dir, "transcript.jsonl");
  writeFileSync(transcriptPath, "bad JSON");
  assert.equal(stop("NO_TOOL_CALL", { transcriptPath }).message, "");
});
