const fields = ["icon", "label", "source", "hostname", "body", "cwd"];
const placeholder = /\{([^{}\n]*)\}/g;

export function validateFormat(format) {
  if (typeof format !== "string" || !format.trim()) throw new Error("Expected a non-empty format string");
  for (const [, name] of format.matchAll(placeholder)) {
    if (!fields.includes(name)) throw new Error(`Unknown format field. Choose from ${fields.join(", ")}`);
  }
}

// Offsets are UTF-16 code units, just like Telegram's MessageEntity offsets.
function append(target, part) {
  for (const entity of part.entities) {
    target.entities.push({ ...entity, offset: target.text.length + entity.offset });
  }
  target.text += part.text;
}

function wrap(part, type) {
  const length = part.text.trimEnd().length;
  if (!length) return;
  // Keep rich body formatting when a wrapper would create invalid Telegram nesting.
  if (part.entities.some((e) => e.type === "pre" || e.type === "code" || type === "code")) return;
  part.entities = part.entities.filter((e) => e.type !== type);
  part.entities.unshift({ type, offset: 0, length });
}

// Match markup only in the template. Inserted values never become markup or
// placeholders, and the body carries its own already-rendered entities.
function renderLine(line, values) {
  const quote = line.startsWith(">");
  if (quote) line = line.replace(/^> ?/, "");
  const result = { text: "", entities: [] };
  let hasField = false;
  let hasValue = false;

  function expand(fragment, type) {
    if (!fragment) return;
    const part = { text: "", entities: [] };
    let start = 0;
    for (const match of fragment.matchAll(placeholder)) {
      part.text += fragment.slice(start, match.index);
      const value = values[match[1]];
      hasField = true;
      start = match.index + match[0].length;
      if (typeof value === "string") {
        part.text += value;
        if (value) hasValue = true;
        else if (fragment[start] === " ") start++;
      } else {
        append(part, value);
        if (value.text) hasValue = true;
      }
    }
    part.text += fragment.slice(start);
    if (type) wrap(part, type);
    append(result, part);
  }

  let start = 0;
  for (const match of line.matchAll(/`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*/g)) {
    expand(line.slice(start, match.index));
    expand(match[1] ?? match[2] ?? match[3], match[1] ? "code" : match[2] ? "bold" : "italic");
    start = match.index + match[0].length;
  }
  expand(line.slice(start));
  if (hasField && !hasValue) return;
  if (quote) wrap(result, "blockquote");
  return result;
}

export function renderTemplate(format, values) {
  const result = { text: "", entities: [] };
  let separator = "";
  for (const line of format.split(/\r?\n/)) {
    if (!line.trim()) {
      if (result.text) separator = "\n\n";
      continue;
    }
    const part = renderLine(line, values);
    if (!part?.text.trim()) continue;
    result.text += separator;
    append(result, part);
    separator = "\n";
  }
  // A template such as {body} can be empty on a completion without a reply.
  if (!result.text) result.text = values.label;
  return result;
}
