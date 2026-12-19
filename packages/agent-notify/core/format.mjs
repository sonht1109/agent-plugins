import { resolve } from "node:path";

const labels = {
  finish: "✅ Finished",
  permission: "🔐 Permission needed",
  question: "❓ Question",
  failed: "❌ Failed",
  test: "agent-notify",
};

// Telegram entities use UTF-16 offsets, the same units as JS string lengths.
// Raw text never goes through an HTML or Markdown parser on Telegram.
export function render({ kind, source, message, questions = [], cwd }) {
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

  add(labels[kind], "bold");
  if (source) {
    add(" · ");
    add(source, "italic");
  }
  if (message) {
    add("\n\n");
    if (kind === "failed") add(message, message.includes("\n") ? "pre" : "blockquote");
    else if (kind === "permission" && !/\s/.test(message)) add(message, "code");
    else markdown(message);
  }
  for (const { prompt, choices } of questions) {
    add("\n\n");
    inline(prompt, "bold");
    for (const choice of choices) {
      add("\n• ");
      inline(choice);
    }
  }
  if (cwd) {
    add("\n\n");
    add(resolve(cwd), "blockquote");
  }
  return { text, entities };
}
