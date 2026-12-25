// OpenCode 2 plugin for agent-autoformat: format the edited files when the agent finishes.
// OpenCode 2 reads "id" and calls "setup".
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { record } from "../../core/format-edits.mjs";
import { isCommitCommand, normalizeEvent } from "../../core/payload.mjs";

const COMMAND = fileURLToPath(new URL("../command.mjs", import.meta.url));
const EDIT_TOOLS = ["edit", "write", "patch", "multi_edit", "apply_patch"];
const SHELL_TOOLS = ["bash", "shell"];

const errorText = (err: unknown) =>
  err instanceof Error ? err.message : String(err);
const warn = (message: string) => console.warn(`[agent-autoformat] ${message}`);

// Runs one mode in a child process. Never throws: a format problem must not stop the tool.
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

function recordEdit(
  sessionID: unknown,
  directory: string | undefined,
  tool: string,
  input: unknown,
) {
  try {
    record(
      normalizeEvent({
        session_id: String(sessionID ?? ""),
        cwd: directory,
        tool_name: tool,
        tool_input: input,
      }),
    );
  } catch (err) {
    warn(`record failed: ${errorText(err)}`);
  }
}

async function setup(ctx: any) {
  const directory = ctx?.location?.directory;
  const sessions = new Set<string>();

  await ctx.tool.hook(
    "execute.before",
    async ({ sessionID, tool, input }: any) => {
      if (!SHELL_TOOLS.includes(tool) || !isCommitCommand(input?.command))
        return;
      const message = await runMode("commit", {
        session_id: sessionID,
        cwd: directory,
        tool_name: tool,
        tool_input: input ?? {},
      });
      if (message) warn(message);
    },
  );

  await ctx.tool.hook(
    "execute.after",
    async ({ sessionID, tool, status, input }: any) => {
      if (status !== "completed" || !EDIT_TOOLS.includes(tool)) return;
      sessions.add(sessionID);
      recordEdit(sessionID, directory, tool, input);
    },
  );

  const controller = new AbortController();
  const types = ["succeeded", "failed", "interrupted"].map(
    (end) => `session.execution.${end}`,
  );
  const listen = async () => {
    for await (const { data } of ctx.event.subscribe({
      types,
      signal: controller.signal,
    })) {
      if (!sessions.delete(data.sessionID)) continue;
      const message = await runMode("flush", {
        session_id: data.sessionID,
        cwd: directory,
      });
      if (message) warn(message);
    }
  };
  const listening = listen().catch(() => {});
  return async () => {
    controller.abort();
    await listening;
  };
}

export default { id: "agent-autoformat", setup };
