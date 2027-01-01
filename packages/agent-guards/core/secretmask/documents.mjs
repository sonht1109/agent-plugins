// Private documents are omitted before ordinary (reversible) masking.
const SESSION = "[SecretMask session data omitted]";
const CONFIG = "[SecretMask config omitted]";
export const SESSION_FORMAT = "agent-guards/secretmask-session";
export const KEY_PREFIX = "smk2k_";
export const PAYLOAD_PREFIX = "smk2d_";
// Keep the variable-length part a simple run, even for very large payloads.
const MARKED = /smk2[kd]_(?=[A-Za-z0-9_-]{20})[A-Za-z0-9_-]+(?:\.[a-f0-9]{32})?/g;
const PLACEHOLDER = /^__(?:SECRET|VG)_[A-Za-z0-9_]+_[a-fA-F0-9]{12}(?:_\d+)?__$/;

export function isMapping(row) {
  return Array.isArray(row) && row.length === 3 &&
    typeof row[0] === "string" && PLACEHOLDER.test(row[0]) &&
    typeof row[1] === "string" && Number.isSafeInteger(row[2]) && row[2] >= 0;
}

export function omitInternalValues(text, masterBody, sessionSecret) {
  let out = text.replace(MARKED, SESSION);
  if (masterBody) out = out.replaceAll(masterBody, SESSION);
  if (sessionSecret) out = out.replaceAll(sessionSecret, SESSION);
  return out;
}

export function privateDocument(obj) {
  if (Array.isArray(obj)) return isMapping(obj) ? SESSION : null;
  if (obj.format === SESSION_FORMAT && obj.v === 2) return SESSION;
  if (obj.v === 1 && Array.isArray(obj.entries) && obj.entries.some(isMapping) &&
      typeof obj.secret === "string" && /^[A-Za-z0-9+/]{43}=$/.test(obj.secret)) {
    return SESSION;
  }

  const rules = obj.patterns;
  if (!rules || typeof rules !== "object" || Array.isArray(rules)) return null;
  const { keywords, regex, exclude } = rules;
  // Match concrete rule objects even in configs with extra or obsolete keys.
  if (Array.isArray(keywords) && keywords.some((k) => typeof k?.value === "string"))
    return CONFIG;
  if (Array.isArray(regex) && regex.some((r) => typeof r?.pattern === "string"))
    return CONFIG;
  // Include/exclude globs are common in unrelated build and lint output.
  if (Array.isArray(exclude) && (typeof obj.block_unknown_placeholders === "boolean" ||
      (typeof obj.enabled === "boolean" && !("include" in rules))))
    return CONFIG;
  return null;
}

// Never remask notices, including when the host sends back a previous result.
export function coverNotices(text, covered) {
  for (const notice of [SESSION, CONFIG]) {
    let pos = text.indexOf(notice);
    while (pos !== -1) {
      covered.fill(1, pos, pos + notice.length);
      pos = text.indexOf(notice, pos + notice.length);
    }
  }
}

// A read tool can prefix each line with its line number. Strip these only
// from a parse candidate, leaving the original offsets and other output intact.
const LINE_NUMBER = /^[ \t]*\d+(?::[ \t]?|\t|→)/gm;
function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// Only parse objects with evidence for a complete document at this level.
// In particular, directory trees often have many nested "entries" arrays.
const FIELDS = new Set([
  "v", "secret", "entries", "format", "patterns", "keywords", "regex",
  "exclude", "include", "enabled", "block_unknown_placeholders",
]);

function candidate({ keys, rules, array, tuple, mapping }) {
  if (array) return tuple ? SESSION : null;
  if (keys.has("v") && (keys.has("format") ||
      (mapping && keys.has("secret") && keys.has("entries")))) return SESSION;
  if (!rules) return null;
  if (rules.has("keywords") || rules.has("regex")) return CONFIG;
  if (rules.has("exclude") && (keys.has("block_unknown_placeholders") ||
      (keys.has("enabled") && !rules.has("include")))) return CONFIG;
  return null;
}

// Process complete objects inside arbitrary logs, even within an unclosed
// outer brace. Scan strings as units so braces inside values stay literal.
export function omitPrivateDocuments(text, decodeStrings = true) {
  if (!text.includes("patterns") && !text.includes("entries") && !text.includes("\\u") &&
      !text.includes(SESSION_FORMAT) && !text.includes("__SECRET_") && !text.includes("__VG_"))
    return text;
  const stack = [];
  const spans = [];
  // Repeated nested candidate keys must not cause quadratic JSON parsing.
  let budget = 8 * text.length;
  const record = (start, end, replacement) => {
    while (spans.length && spans.at(-1).start >= start) spans.pop();
    spans.push({ start, end, replacement });
  };
  // Consume escaped quotes outside strings too. Otherwise an unterminated
  // string can retry the entire tail from each escaped quote.
  // Consume long unescaped spans in a single run. A multi-megabyte payload
  // must not allocate one regex backtracking frame per character.
  const token = /[{}\[\]]|\\"|"[^"\\\r\n]*(?:\\[^\r\n][^"\\\r\n]*)*"/g;
  for (let match; (match = token.exec(text)); ) {
    const word = match[0];
    const start = match.index;
    const end = token.lastIndex;
    if (word === "{" || word === "[") {
      stack.push({ start, array: word === "[", keys: new Set() });
    } else if (word === "}" || word === "]") {
      const frame = stack.pop();
      if (!frame) continue;
      const parent = stack.at(-1);
      if (parent?.last === "patterns") parent.rules = frame.keys;
      if (parent?.last === "entries" && frame.mapping) parent.mapping = true;
      const type = candidate(frame);
      if (!type) continue;
      const length = end - frame.start;
      let notice;
      if (length > budget) {
        // Omit a deeply repeated candidate rather than parsing it again.
        notice = type;
      } else {
        budget -= length;
        const raw = text.slice(frame.start, end);
        const obj = parse(raw) ?? (raw.includes("\n") && parse(raw.replace(LINE_NUMBER, "")));
        notice = obj && privateDocument(obj);
      }
      if (notice) {
        if (frame.array && parent) parent.mapping = true;
        // Keep a JSON value valid when replacing a nested object.
        let prev = frame.start - 1;
        while (prev >= 0 && /\s/.test(text[prev])) prev--;
        const nested = text[prev] === "[" || text[prev] === "," || (stack.length && text[prev] === ":");
        record(frame.start, end, nested ? JSON.stringify(notice) : notice);
      }
    } else if (word[0] === '"') {
      // Decode before quote recovery: punctuation may follow a quoted dump.
      if (decodeStrings && word.includes("\\") && (word.includes("{") || word.includes("[") || word.includes("\\u"))) {
        const decoded = parse(word);
        if (typeof decoded === "string") {
          const masked = omitPrivateDocuments(decoded, false);
          if (masked !== decoded) {
            record(start, end, JSON.stringify(masked));
            continue;
          }
        }
      }
      // A stray quote in prose can consume the opening quote of an
      // encoded document, or the first key's quote in a raw one.
      if (decodeStrings && (text[end] === "{" || text[end] === "[") && text[end + 1] === "\\") {
        token.lastIndex = end - 1;
        continue;
      }
      if (/\{\s*"$/.test(word) && text[end] && !/[\s:,\]}]/.test(text[end])) {
        token.lastIndex = end - 1;
        const brace = word.lastIndexOf("{");
        stack.push({ start: start + brace, keys: new Set() });
        continue;
      }
      if (stack.length) {
        let next = end;
        while (next < text.length && /\s/.test(text[next])) next++;
        const key = word.includes("\\u") ? parse(word) : word.slice(1, -1);
        const frame = stack.at(-1);
        if (frame.array && !frame.seen) {
          frame.seen = true;
          frame.tuple = typeof key === "string" && PLACEHOLDER.test(key);
        }
        frame.last = text[next] === ":" && FIELDS.has(key) ? key : null;
        if (frame.last) frame.keys.add(frame.last);
      }
    }
  }
  // A truncated tuple is ambiguous unless it follows a confirmed sibling
  // or appears inside a recognizable legacy session.
  for (let i = 0; i < stack.length; i++) {
    const frame = stack[i];
    if (frame.last === "entries" && frame.keys.has("v") && frame.keys.has("secret") &&
        (stack[i + 1]?.mapping || stack[i + 2]?.tuple)) {
      record(frame.start, text.length, SESSION);
      break;
    }
    if (frame.tuple && stack[i - 1]?.mapping) {
      record(frame.start, text.length, SESSION);
      break;
    }
  }
  if (spans.length) {
    const parts = [];
    let cursor = 0;
    for (const { start, end, replacement } of spans) {
      parts.push(text.slice(cursor, start), replacement);
      cursor = end;
    }
    parts.push(text.slice(cursor));
    text = parts.join("");
  }
  return text;
}
