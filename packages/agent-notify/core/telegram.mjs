import { setTimeout as delay } from "node:timers/promises";
import { loadConfig } from "./config.mjs";
import { render } from "./format.mjs";

const limit = 4096;

// Keep the last line intact whenever it fits on a page.
export function* pages(message) {
  let budget = limit;
  while (message.length > budget) {
    let end = message.lastIndexOf("\n", budget - 1) + 1;
    if (end < budget / 2 && (!end || message.length - end > budget)) {
      end = message.lastIndexOf(" ", budget - 1) + 1;
      if (end < budget / 2) end = budget;
    }
    if (/[\uD800-\uDBFF]/.test(message[end - 1])) end--;
    yield message.slice(0, end);
    message = message.slice(end);
    // Leave room for the continuation label, including both page numbers.
    budget = limit - 40;
  }
  if (message) yield message;
}

// Clip spans to each page, including code fences that cross a page break.
export function formatPages(message) {
  const { text, entities = [] } = typeof message === "string" ? { text: message } : message;
  const chunks = [...pages(text)];
  let start = 0;
  let cursor = 0;
  let active = [];
  return chunks.map((chunk, index) => {
    const label = index ? `↪️ Continued ${index + 1}/${chunks.length}\n\n` : "";
    const spans = label ? [{ type: "italic", offset: 0, length: label.trimEnd().length }] : [];
    const end = start + chunk.length;
    // A quote can span pages while styles inside it start and end on either page.
    while (cursor < entities.length && entities[cursor].offset < end) active.push(entities[cursor++]);
    for (const entity of active) {
      const from = Math.max(entity.offset, start);
      const to = Math.min(entity.offset + entity.length, end);
      const length = text.slice(from, to).trimEnd().length;
      if (length) spans.push({ ...entity, offset: label.length + from - start, length });
    }
    active = active.filter((entity) => entity.offset + entity.length > end);
    start = end;
    const page = { text: label + chunk };
    if (spans.length) page.entities = spans;
    return page;
  });
}

const hints = {
  400: "Check the destination ID and start a chat with the bot",
  401: "Check the bot token",
  403: "Check whether the bot can post to this destination",
  404: "Check the bot token",
  429: "Rate limited. Try again later",
};

async function sendTo(botToken, chatId, parts, post) {
  for (const [index, page] of parts.entries()) {
    if (index) await delay(1000);
    const response = await post(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, ...page, link_preview_options: { is_disabled: true } }),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok) {
      const code = Number.isInteger(result?.error_code) ? result.error_code : response.status;
      return `Telegram error ${code}. ${hints[code] ?? "Check the bot and destination"}`;
    }
  }
}

export async function send({ botToken, targets }, message, post = fetch) {
  const parts = formatPages(message);
  // A rejected channel post must not interrupt delivery to the private chat.
  const results = await Promise.all(targets.map(async ({ id, name }) => {
    // A fetch error can include the bot URL. Never print it or the API response.
    const error = await sendTo(botToken, id, parts, post).catch((err) =>
      err?.name === "TimeoutError" ? "Request timed out" : "Check the network connection");
    return error && `${name} — ${error}`;
  }));
  const failures = results.filter(Boolean);
  if (failures.length) throw new Error(`Telegram delivery failed for ${failures.join(", ")}`);
}

// Hosts never wait on Telegram. Keep successive messages in order within a plugin.
let queue = Promise.resolve();
export function notify(event) {
  if (!event) return;
  queue = queue.then(async () => {
    const config = loadConfig();
    if (config.events.includes(event.kind)) await send(config, render(event, config));
  }).catch(() => {
    // Never surface the bot URL or interrupt a tool or permission prompt.
  });
  return queue;
}
