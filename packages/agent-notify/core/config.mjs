import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { kinds, text } from "./events.mjs";
import { validateFormat } from "./template.mjs";

export function configHome() {
  const dir = process.env.XDG_CONFIG_HOME;
  return dir && isAbsolute(dir) ? dir : join(homedir(), ".config");
}

export function configPath() {
  return join(configHome(), "agent-notify", "config.json");
}

function resolve(value, env) {
  const input = text(value);
  const ref = /^\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))$/.exec(input);
  if (ref) return text(env[ref[1] ?? ref[2]]);
  return input.includes("$") ? "" : input;
}

export function loadConfig(file = configPath(), env = process.env) {
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(error.code === "ENOENT" ? "Run agent-notify init first" : "Cannot read config JSON");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Expected a JSON object");
  if (raw.enabled === false) return { events: [] };
  if (raw.enabled !== undefined && raw.enabled !== true) throw new Error("Invalid enabled flag");
  const events = raw.events === undefined ? kinds : raw.events;
  if (!Array.isArray(events) || !events.every((kind) => kinds.includes(kind))) {
    throw new Error("Invalid notification events");
  }
  const botToken = resolve(raw.botToken ?? raw.bot_token, env);
  const destination = (value) => Number.isSafeInteger(value) ? String(value) : resolve(value, env);
  const chat = destination(raw.chatId) || destination(raw.chat_id);
  const channel = destination(raw.channelId) || destination(raw.channel_id);
  const targets = [];
  if (chat) targets.push({ name: "chatId", id: chat });
  if (channel && channel !== chat) targets.push({ name: "channelId", id: channel });
  if (!botToken || /[\s/?#]/.test(botToken)) throw new Error("Check botToken and its exported environment variable");
  if (!targets.length) throw new Error("Check chatId or channelId and their exported environment variables");
  const config = { botToken, targets, events };
  if (raw.format !== undefined) {
    validateFormat(raw.format);
    config.format = raw.format;
  }
  if (raw.icons !== undefined) {
    const names = [...kinds, "test"];
    if (!raw.icons || typeof raw.icons !== "object" || Array.isArray(raw.icons) ||
        Object.entries(raw.icons).some(([key, value]) =>
          !names.includes(key) || typeof value !== "string" || /[\r\n]/.test(value))) {
      throw new Error(`Expected icons to map ${names.join(", ")} to single-line strings`);
    }
    config.icons = raw.icons;
  }
  return config;
}
