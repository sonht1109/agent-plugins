import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { fromHook } from "../adapters/hooks.mjs";
import { stopReply } from "../adapters/transcript.mjs";
import { notify } from "../core/telegram.mjs";

const [, , tool, event] = process.argv;
try {
  process.stdin.setEncoding("utf8");
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  if (tool === "--deliver") {
    const payload = JSON.parse(input);
    const notice = payload.notice ?? payload;
    // Copilot and agy can flush the transcript just after the stop hook starts.
    if (payload.transcript && !notice.message) {
      for (const wait of [100, 200, 300, 400]) {
        await delay(wait);
        const message = stopReply(payload.transcript.tool, payload.transcript.path);
        if (message) {
          notice.message = message;
          break;
        }
      }
    }
    await notify(notice);
  } else {
    const data = JSON.parse(input);
    const notice = fromHook(tool, event, data);
    if (notice) {
      const payload = notice.kind === "finish" && !notice.message &&
        (tool === "copilot" || tool === "agy") && typeof data?.transcriptPath === "string"
        ? { notice, transcript: { tool, path: data.transcriptPath } }
        : notice;
      // The host waits for command hooks. Pass only the normalized event over
      // stdin so network latency never holds up the permission dialog.
      const worker = spawn(process.execPath, [fileURLToPath(import.meta.url), "--deliver"], {
        detached: true, stdio: ["pipe", "ignore", "ignore"],
      });
      worker.on("error", () => {});
      worker.stdin.on("error", () => {});
      worker.stdin.end(JSON.stringify(payload));
      worker.unref();
    }
  }
} catch {
  // Bad hook input or a missing worker must never change a tool decision.
}
if (tool !== "--deliver") process.stdout.write("{}");
