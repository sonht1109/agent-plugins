// Codex statusline provider, UI extensions v1. stdout is reserved for MCP JSON-RPC.
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { ansiSegments } from "../../core/ansi.mjs";
import { createLiveStatusline } from "../../core/live.mjs";
import { buildCodexData } from "../../core/sources/codex.mjs";

const { version } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
const live = createLiveStatusline();
const uri = "ui://agent-statusline/footer";
const mimeType = "application/json";
const tool = {
  name: "statusline",
  title: "Agent Statusline",
  description: "Display the configured agent-statusline footer in Codex CLI.",
  inputSchema: { type: "object", properties: {} },
  _meta: { "openai/ui": { entrypoints: [{ type: "statusline", resourceUri: uri }] } },
};

// Codex lays out the footer itself. Preserve flexible gaps without guessing the terminal width.
const flexSeparator = "\0";
function footer(state) {
  if (!state?.thread) return null;
  const lines = live.render(buildCodexData(state), { flexSeparator });
  const rows = [];
  let nodes = 1;
  let bytes = 0;
  for (const line of lines) {
    const children = [];
    nodes++;
    for (const [i, side] of line.split(flexSeparator).entries()) {
      if (i) {
        children.push({ type: "spacer" });
        if (++nodes > 256) return "agent-statusline exceeds Codex footer limits";
      }
      for (const { text, fg, bg, bold } of ansiSegments(side)) {
        const clean = text.replace(/[\x00-\x1f\x7f]/g, " ");
        const props = { color: fg, weight: bold ? "bold" : undefined, preserveWhitespace: true };
        const span = { type: "text", props, children: [clean] };
        children.push(bg ? { type: "row", props: { gap: 0, background: bg }, children: [span] } : span);
        nodes += bg ? 3 : 2;
        bytes += Buffer.byteLength(clean);
        // An invalid tree stops future reads. Keep the provider alive for the next config edit.
        if (nodes > 256 || bytes > 16384) return "agent-statusline exceeds Codex footer limits";
      }
    }
    if (children.length) rows.push({ type: "row", props: { gap: 0 }, children });
  }
  return rows.length ? { type: "col", props: { gap: 0 }, children: rows } : null;
}

function respond(method, params) {
  switch (method) {
    case "initialize":
      return {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: "agent-statusline", version },
      };
    case "ping":
      return {};
    case "tools/list":
      return { tools: [tool] };
    case "tools/call":
      if (params.name !== tool.name) return null;
      return { content: [{ type: "text", text: `The statusline resource is ${uri}.` }] };
    case "resources/list":
      return { resources: [{ uri, name: "footer", mimeType }] };
    case "resources/templates/list":
      return { resourceTemplates: [] };
    case "resources/read": {
      if (params.uri !== uri) return null;
      const text = JSON.stringify(footer(params._meta?.["com.openai/codex-statusline-state"]));
      return { contents: [{ uri, mimeType, text }] };
    }
    default:
      return undefined;
  }
}

for await (const line of createInterface({ input: process.stdin })) {
  const reply = { jsonrpc: "2.0", id: null };
  try {
    const request = JSON.parse(line);
    if (typeof request?.method !== "string") {
      reply.error = { code: -32600, message: "Invalid request" };
    } else {
      if (!("id" in request)) continue;
      reply.id = request.id;
      const result = respond(request.method, request.params ?? {});
      if (result === undefined) reply.error = { code: -32601, message: "Method not found" };
      else if (result === null) reply.error = { code: -32602, message: "Invalid parameters" };
      else reply.result = result;
    }
  } catch (err) {
    reply.error =
      err instanceof SyntaxError
        ? { code: -32700, message: "Parse error" }
        : { code: -32603, message: "Internal error" };
  }
  process.stdout.write(JSON.stringify(reply) + "\n");
}
