import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { fromHook } from "../adapters/hooks.mjs";
import { notify } from "../core/telegram.mjs";

const [, , tool, event] = process.argv;
try {
  process.stdin.setEncoding("utf8");
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  if (tool === "--deliver") {
    await notify(JSON.parse(input));
  } else {
    const notice = fromHook(tool, event, JSON.parse(input));
    if (notice) {
      // The host waits for command hooks. Pass only the normalized event over
      // stdin so network latency never holds up the permission dialog.
      const worker = spawn(process.execPath, [fileURLToPath(import.meta.url), "--deliver"], {
        detached: true, stdio: ["pipe", "ignore", "ignore"],
      });
      worker.on("error", () => {});
      worker.stdin.on("error", () => {});
      worker.stdin.end(JSON.stringify(notice));
      worker.unref();
    }
  }
} catch {
  // Bad hook input or a missing worker must never change a tool decision.
}
if (tool !== "--deliver") process.stdout.write("{}");
