// Pi extension for agent-autoformat: format the edited files when the agent finishes.
// Pi runs extensions in one process. The file list is written in this process and
// the format runs in a child process, so prettier output does not reach the Pi UI.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { record } from "../../core/format-edits.mjs";
import { isCommitCommand, normalizeEvent } from "../../core/payload.mjs";

const COMMAND = fileURLToPath(new URL("../command.mjs", import.meta.url));
const EDIT_TOOLS = ["edit", "write", "patch", "multi_edit", "apply_patch"];
const SHELL_TOOLS = ["bash", "shell"];

const errorText = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

// Runs one mode in a child process. Never throws: a format problem must not stop Pi.
function runMode(mode: string, raw: object): Promise<string> {
  return new Promise((resolve) => {
    try {
      const child = spawn(process.execPath, [COMMAND, mode], {
        stdio: ["pipe", "pipe", "ignore"],
      });
      let output = "";
      child.stdout.on("data", (data) => (output += data));
      child.on("error", () => resolve(""));
      child.on("close", (code) => {
        // The script itself always exits with 0.
        if (code)
          return resolve(
            mode === "flush" ? "Format hook: cannot start node." : "",
          );
        try {
          resolve(JSON.parse(output).systemMessage ?? "");
        } catch {
          resolve("");
        }
      });
      child.stdin.on("error", () => {});
      child.stdin.end(JSON.stringify(raw));
    } catch {
      resolve("");
    }
  });
}

export default function agentAutoformat(pi: ExtensionAPI): void {
  const sessionId = (ctx: any): string => {
    try {
      return String(ctx?.sessionManager?.getSessionId?.() ?? "");
    } catch {
      return "";
    }
  };
  const cwdOf = (ctx: any): string => ctx?.cwd || process.cwd();
  const rawOf = (event: any, ctx: any) => ({
    session_id: sessionId(ctx),
    cwd: cwdOf(ctx),
    tool_name: event?.toolName ?? "",
    tool_input: event?.input ?? {},
  });
  const flush = async (ctx: any) => {
    const message = await runMode("flush", {
      session_id: sessionId(ctx),
      cwd: cwdOf(ctx),
    });
    if (message) console.warn(`[agent-autoformat] ${message}`);
  };

  pi.on("tool_result", (event: any, ctx: any) => {
    try {
      if (!EDIT_TOOLS.includes(event?.toolName)) return;
      record(normalizeEvent(rawOf(event, ctx)));
    } catch (err) {
      console.warn(`[agent-autoformat] record failed: ${errorText(err)}`);
    }
  });

  pi.on("tool_call", async (event: any, ctx: any) => {
    try {
      if (!SHELL_TOOLS.includes(event?.toolName)) return;
      const raw = rawOf(event, ctx);
      if (!isCommitCommand(event?.input?.command)) return;
      const message = await runMode("commit", raw);
      if (message) console.warn(`[agent-autoformat] ${message}`);
    } catch (err) {
      console.warn(`[agent-autoformat] commit failed: ${errorText(err)}`);
    }
  });

  // Pi can retry after agent_end. agent_settled is the final idle boundary.
  pi.on("agent_settled", async (_event: any, ctx: any) => {
    await flush(ctx);
  });

  pi.on("session_shutdown", async (_event: any, ctx: any) => {
    await flush(ctx);
  });
}
