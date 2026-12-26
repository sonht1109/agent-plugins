import os from "node:os";
import { resolve } from "node:path";
import { renderTemplate } from "./template.mjs";

const labels = {
  finish: ["✅", "Finished"],
  permission: ["🔐", "Permission needed"],
  question: ["❓", "Question"],
  failed: ["❌", "Failed"],
  test: ["", "agent-notify"],
};

function localHostname() {
  try {
    return os.hostname().trim();
  } catch {
    return "";
  }
}

// Telegram entities use UTF-16 offsets, the same units as JS string lengths.
// Raw text never goes through an HTML or Markdown parser on Telegram.
function renderBody({ kind, message, questions = [] }) {
  let text = "";
  const entities = [];
  function add(value, type, language) {
    if (!value) return;
    if (type && value.trim()) {
      const entity = { type, offset: text.length, length: value.trimEnd().length };
      if (language) entity.language = language;
      entities.push(entity);
    }
    text += value;
  }

  function inline(line, style) {
    let start = 0;
    for (const match of line.matchAll(/`([^`\n]+)`|\*\*([^*\n]+)\*\*/g)) {
      add(line.slice(start, match.index), style);
      add(match[1] ?? match[2], match[1] ? "code" : "bold");
      start = match.index + match[0].length;
    }
    add(line.slice(start), style);
  }

  function markdown(body) {
    const lines = body.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (i) add("\n");
      const line = lines[i];
      const fence = /^ {0,3}(`{3,}|~{3,})\s*([\w.+#-]*)\s*$/.exec(line);
      if (fence) {
        const start = ++i;
        while (i < lines.length && lines[i].trim() !== fence[1]) i++;
        add(lines.slice(start, i).join("\n"), "pre", fence[2]);
      } else if (/^#{1,6} +/.test(line)) {
        inline(line.replace(/^#{1,6} +/, ""), "bold");
      } else {
        inline(line.replace(/^( *)[-*] +/, "$1• "));
      }
    }
  }

  if (message) {
    if (kind === "failed") add(message, message.includes("\n") ? "pre" : "blockquote");
    else if (kind === "permission" && !/\s/.test(message)) add(message, "code");
    else markdown(message);
  }
  for (const { prompt, choices } of questions) {
    if (text) add("\n\n");
    inline(prompt, "bold");
    for (const choice of choices) {
      add("\n• ");
      inline(choice);
    }
  }
  return { text, entities };
}

export function render(event, { format, icons } = {}) {
  const { kind, source = "", cwd } = event;
  const [defaultIcon, label] = labels[kind];
  const icon = icons?.[kind] ?? defaultIcon;
  const hostname = localHostname();
  if (format === undefined) {
    const heading = [
      "**{icon} {label}**", source && "*{source}*", hostname && "`{hostname}`",
    ].filter(Boolean).join(" · ");
    format = heading + "\n\n{body}\n\n> {cwd}";
  }
  return renderTemplate(format, {
    icon, label, source, hostname, cwd: cwd ? resolve(cwd) : "", body: renderBody(event),
  });
}
