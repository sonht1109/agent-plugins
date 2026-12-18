// Use Codex's own config editor so TOML comments and unrelated settings survive.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { configFile, packageRoot } from "../core/paths.mjs";

const name = "agent-statusline";
const relative = path.join("adapters", "codex", "server.mjs");
const script = path.join(packageRoot(), relative);
const result = (status, message) => ({ tool: "codex", status, message });
const select = "Start a new Codex conversation and select Agent Statusline in /statusline";

function mcp(args, env) {
  return spawnSync("codex", ["mcp", ...args], { env, encoding: "utf8", timeout: 10_000 });
}

export function codexProvider(env) {
  const r = mcp(["list", "--json"], env);
  if (r.error?.code === "ENOENT") return { missingCli: true };
  // Never echo the inventory. Other MCP servers can have private environment variables.
  const error = 'cannot inspect Codex MCP servers. Check "codex mcp list --json"';
  if (r.status !== 0) return { error };
  try {
    const entries = JSON.parse(r.stdout);
    if (!Array.isArray(entries)) return { error };
    const entry = entries.find((item) => item?.name === name);
    if (!entry) return {};
    const { type, command, args } = entry.transport ?? {};
    const file = Array.isArray(args) && args.length === 1 ? args[0] : null;
    if (
      type !== "stdio" ||
      !/^node(?:\.exe)?$/.test(path.basename(command ?? "")) ||
      typeof file !== "string" ||
      (file !== script && !file.endsWith(path.join(path.sep, name, relative)))
    )
      return { conflict: true };
    return {
      script: file,
      root: path.resolve(file, "../../.."),
      disabled: entry.enabled === false,
      command,
      config: entry.transport.env?.AGENT_STATUSLINE_CONFIG,
      cache: entry.transport.env?.XDG_CACHE_HOME,
      noColor: entry.transport.env?.NO_COLOR,
    };
  } catch {
    return { error };
  }
}

export function changeCodex(action, env) {
  const current = codexProvider(env);
  if (current.missingCli) return result("skipped", "codex CLI not found");
  if (current.error) return result("failed", current.error);
  if (current.conflict)
    return result(action === "install" ? "failed" : "skipped", `another MCP server uses "${name}". Nothing changed`);
  if (action !== "install" && !current.script) return result("skipped", "not installed");
  if (action === "uninstall") {
    if (mcp(["remove", name], env).status !== 0) return result("failed", `codex mcp remove ${name} failed`);
    return result("ok", "removed the provider. Choose Default status line in /statusline");
  }
  if (current.disabled) return result("skipped", "the Codex MCP server is disabled. Enable it in config.toml");
  // Codex filters the environment of stdio servers. Forward the resolved config
  // path explicitly, including overrides from XDG_CONFIG_HOME.
  const config = configFile(env);
  const cache = env.XDG_CACHE_HOME && path.isAbsolute(env.XDG_CACHE_HOME) ? env.XDG_CACHE_HOME : undefined;
  const noColor = env.NO_COLOR ? "1" : undefined;
  const same =
    current.command === process.execPath &&
    current.config === config &&
    current.cache === cache &&
    current.noColor === noColor;
  if (current.script === script && (action === "update" || same)) {
    return result("ok", action === "update" ? `Codex loads ${script}. Restart Codex` : `already registered. ${select}`);
  }
  if (current.script && action === "update") {
    return result("skipped", `Codex loads ${current.script}. Run "agent-statusline install codex" to switch copies`);
  }
  const args = ["add", name, "--env", `AGENT_STATUSLINE_CONFIG=${config}`];
  if (cache) args.push("--env", `XDG_CACHE_HOME=${cache}`);
  if (noColor) args.push("--env", "NO_COLOR=1");
  args.push("--", process.execPath, script);
  if (mcp(args, env).status !== 0) return result("failed", `codex mcp add ${name} failed`);
  return result("ok", `registered the MCP provider. ${select}`);
}
