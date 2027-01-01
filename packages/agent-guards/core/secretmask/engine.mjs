// secretmask engine: redacts secrets to placeholders and restores them.
// This file has no I/O for session state. The hook runtime (hook.mjs) and the
// in-process adapters (OpenCode, Pi) keep the session.
import { createHmac, randomBytes } from "node:crypto";
import * as fs from "node:fs";
import path from "node:path";
import { globalFile, SECRETMASK_CONFIG_FILE } from "../paths.mjs";
import { coverNotices, omitInternalValues, omitPrivateDocuments, privateDocument } from "./documents.mjs";
import { LEGACY_PREFIX, PLACEHOLDER_PREFIX } from "./prefix.mjs";

export { LEGACY_PREFIX, PLACEHOLDER_PREFIX };
export const CONFIG_FILE = SECRETMASK_CONFIG_FILE;
/** The value at load time. loadConfig() reads globalFile() again on each call. */
export const DEFAULT_GLOBAL_CONFIG = globalFile(CONFIG_FILE);
const DEFAULT_TTL_MS = 60 * 60 * 1000;

// ============================================================================
// Configuration
// ============================================================================

export function parseDurationMs(input) {
  const raw = String(input ?? "").trim();
  const m = raw.match(/^(\d+(?:\.\d+)?)(ms|s|m|h|d)$/);
  if (!m) return DEFAULT_TTL_MS;
  const value = Number(m[1]);
  if (!Number.isFinite(value) || value < 0) return DEFAULT_TTL_MS;
  const unit = { ms: 1, s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[m[2]];
  return value * unit;
}

export function normalizeConfig(raw) {
  const cfg = raw && typeof raw === "object" ? raw : {};
  const session =
    cfg.session && typeof cfg.session === "object" ? cfg.session : {};
  const maxMappings = Number(session.max_mappings);
  return {
    enabled: Boolean(cfg.enabled),
    debug: Boolean(cfg.debug),
    prefix: PLACEHOLDER_PREFIX,
    ttlMs: parseDurationMs(session.ttl ?? "1h"),
    maxMappings:
      Number.isFinite(maxMappings) && maxMappings > 0 ? maxMappings : 100000,
    blockUnknownPlaceholders: cfg.block_unknown_placeholders !== false,
    patterns:
      cfg.patterns && typeof cfg.patterns === "object" ? cfg.patterns : {},
  };
}

export function getConfigCandidates(cwd, global = globalFile(CONFIG_FILE)) {
  const dir = String(cwd || process.cwd());
  const list = [path.join(dir, CONFIG_FILE), global];
  const env = process.env.SECRETMASK_CONFIG;
  if (env) list.unshift(path.resolve(dir, env));
  return list;
}

// A missing or bad config file is not an error. The built-in secret rules stay on.
export function loadConfig(cwd, { globalFile } = {}) {
  for (const file of getConfigCandidates(cwd, globalFile)) {
    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      continue;
    }
    return { ...normalizeConfig(raw), loadedFrom: file };
  }
  return { ...normalizeConfig({ enabled: false }), loadedFrom: "" };
}

// ============================================================================
// Patterns
// ============================================================================

export function sanitizeCategory(input) {
  const upper = String(input ?? "")
    .trim()
    .toUpperCase();
  const safe = upper.replace(/[^A-Z0-9_]/g, "_").replace(/_+/g, "_");
  return safe || "TEXT";
}

// Credential rules. They are always on, also with no config file or with enabled=false.
// A config cannot turn them off. To remove one, edit this list.
const ENV_REF = String.raw`(?!\$\{|process\.env\.|import\.meta\.env\.|deno\.env\.|env\.|config\.|settings\.|secret\.|secrets\.)`;
const KEY_PREFIX = String.raw`(?<=(?:^|[\s{[,;])['"]?(?:[a-z0-9]{1,32}[_.\-]){0,4}`;

// A JSON "key" can name a telemetry attribute. Check case separately from
// the case-insensitive credential rule, and require the entire quoted value.
function isJsonAttributeName(match) {
  const { input, index } = match;
  if (input[index + match[0].length] !== '"' ||
      !/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/.test(match[0])) return false;
  const field = /(?<=(?:^|[\s{,])"key"\s*:\s*")/y;
  field.lastIndex = index;
  return field.test(input);
}

export const BUILTIN_SECRETS = [
  {
    pattern: String.raw`\bAKIA[0-9A-Z]{16}\b`,
    flags: "",
    category: "AWS_ACCESS_KEY_ID",
  },
  {
    pattern: String.raw`\bASIA[0-9A-Z]{16}\b`,
    flags: "",
    category: "AWS_SESSION_KEY_ID",
  },
  {
    pattern: String.raw`(?<=aws[_-]?secret[_-]?access[_-]?key\s*[=:]\s*['"]?)[A-Za-z0-9/+=]{40}`,
    flags: "i",
    category: "AWS_SECRET_ACCESS_KEY",
  },
  {
    pattern: String.raw`(?<="private_key"\s*:\s*")[^"]{20,}`,
    flags: "",
    category: "GCP_PRIVATE_KEY",
  },
  {
    pattern: String.raw`-----BEGIN(?:\s+(?:RSA|EC|DSA|OPENSSH|PGP))?\s+PRIVATE KEY(?:\s+BLOCK)?-----[\s\S]*?-----END(?:\s+(?:RSA|EC|DSA|OPENSSH|PGP))?\s+PRIVATE KEY(?:\s+BLOCK)?-----`,
    flags: "",
    category: "PRIVATE_KEY",
  },
  {
    pattern: String.raw`-----BEGIN(?:\s+(?:RSA|EC|DSA|OPENSSH|PGP))?\s+PRIVATE KEY(?:\s+BLOCK)?-----`,
    flags: "",
    category: "PRIVATE_KEY_HEADER",
  },
  {
    pattern: String.raw`\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_\-]{20,}\b`,
    flags: "",
    category: "OPENAI_API_KEY",
  },
  {
    pattern: String.raw`\bsk-ant-[A-Za-z0-9\-_]{20,}\b`,
    flags: "",
    category: "ANTHROPIC_API_KEY",
  },
  {
    pattern: String.raw`\bAIza[A-Za-z0-9_-]{35}\b`,
    flags: "",
    category: "GOOGLE_API_KEY",
  },
  {
    pattern: String.raw`\bxox(?:b-[0-9]{10,13}-[0-9]{10,13}[A-Za-z0-9-]*|[pe](?:-[0-9]{10,13}){3}-[A-Za-z0-9-]{28,34}|a-[0-9]-[A-Z0-9]+-[0-9]+-[a-z0-9]+|r-[A-Za-z0-9-]{10,}|s-[0-9]+-[A-Za-z0-9-]{10,})\b`,
    flags: "i",
    category: "SLACK_TOKEN",
  },
  {
    pattern: String.raw`https://hooks\.slack\.com/services/T[A-Za-z0-9_]{8,}/B[A-Za-z0-9_]{8,}/[A-Za-z0-9_]{20,}`,
    flags: "",
    category: "SLACK_WEBHOOK_URL",
  },
  {
    pattern: String.raw`\b[rs]k_(?:test|live|prod)_[A-Za-z0-9]{10,99}\b`,
    flags: "",
    category: "STRIPE_API_KEY",
  },
  {
    pattern: String.raw`\b(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{22,}\b`,
    flags: "",
    category: "GITHUB_TOKEN",
  },
  {
    pattern: String.raw`\bglpat-[0-9A-Za-z\-_]{20,}\b`,
    flags: "",
    category: "GITLAB_TOKEN",
  },
  {
    pattern: String.raw`\beyJ[A-Za-z0-9\-_]{10,}\.eyJ[A-Za-z0-9\-_]{10,}\.[A-Za-z0-9\-_.+/=]{10,}\b`,
    flags: "",
    category: "JWT",
  },
  {
    pattern: String.raw`\bhvs\.[A-Za-z0-9_-]{24,}\b`,
    flags: "",
    category: "VAULT_TOKEN",
  },
  {
    pattern: String.raw`\bs\.[A-Za-z0-9]{24,}\b`,
    flags: "",
    category: "VAULT_SERVICE_TOKEN",
  },
  {
    pattern: String.raw`\bdp\.pt\.[A-Za-z0-9]+\b`,
    flags: "",
    category: "DOPPLER_TOKEN",
  },
  {
    pattern: String.raw`\bop://[^\s"]+`,
    flags: "",
    category: "ONEPASSWORD_REF",
  },
  {
    pattern: String.raw`\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b`,
    flags: "",
    category: "SENDGRID_API_KEY",
  },
  {
    pattern: String.raw`\bnpm_[A-Za-z0-9]{36}\b`,
    flags: "",
    category: "NPM_TOKEN",
  },
  {
    pattern: String.raw`\bATATT[A-Za-z0-9_\-=]{20,}`,
    flags: "",
    category: "ATLASSIAN_API_TOKEN",
  },
  {
    pattern: String.raw`\b[0-9]{8,10}:AA[A-Za-z0-9_-]{33}(?![A-Za-z0-9_-])`,
    flags: "",
    category: "TELEGRAM_BOT_TOKEN",
  },
  {
    pattern: String.raw`(?<=\bhttps?://)[0-9a-f]{32}(?::[0-9a-f]{32})?(?=@[a-z0-9.\-]+(?::[0-9]+)?/[0-9]+)`,
    flags: "i",
    category: "SENTRY_DSN",
  },
  {
    pattern: String.raw`(?<=\bAuthorization['"]?\s*[:=]\s*['"]?(?:Basic|Bearer|Token)\s+)[A-Za-z0-9\-_.~+/]{8,}=*`,
    flags: "i",
    category: "AUTH_HEADER",
  },
  {
    pattern: String.raw`(?<=[a-z][a-z0-9+.\-]{0,31}://(?:[^:/\s]{1,64})?:)[^\s/?#]{3,}(?=@)`,
    flags: "i",
    category: "URL_PASSWORD",
  },
  {
    pattern:
      KEY_PREFIX +
      String.raw`(?:api[_-]?keys?|apikeys?|client[_-]?secret|app[_-]?secret|password|passwd|pwd|access[_-]?token|refresh[_-]?token|auth[_-]?token|bearer|private[_-]?key|vault[_-]?token|doppler[_-]?token|stripe[_-]?(?:key|secret)|sendgrid[_-]?key|npm[_-]?token|secret|token|credential|credentials|key|access|refresh)['"]?\s*[=:]\s*['"]?)` +
      ENV_REF +
      String.raw`[A-Za-z0-9][A-Za-z0-9\-_./+=]{19,}`,
    flags: "i",
    category: "SENSITIVE_VALUE",
    skipMatch: isJsonAttributeName,
  },
  {
    pattern:
      KEY_PREFIX +
      String.raw`(?:password|passwd|pwd|pass)['"]?\s*[=:]\s*['"]?)` +
      ENV_REF +
      String.raw`[^\s'"]{8,}`,
    flags: "i",
    category: "PASSWORD_VALUE",
  },
];

function peelInlineFlags(pattern, flags) {
  let p = String(pattern ?? "");
  let f = String(flags ?? "");
  for (;;) {
    const m = p.match(/^\(\?([im])\)/);
    if (!m) break;
    p = p.slice(4);
    if (!f.includes(m[1])) f += m[1];
  }
  return { pattern: p, flags: f };
}

function compileRule(rule) {
  const flags = rule.flags.includes("g") ? rule.flags : `${rule.flags}g`;
  return { ...rule, re: new RegExp(rule.pattern, flags) };
}

// includeConfigRules=false keeps only BUILTIN_SECRETS and patterns.exclude.
// A config regex that does not compile is skipped, so one bad rule does not stop the rest.
export function buildPatternSet(patterns, includeConfigRules = true) {
  const raw = patterns && typeof patterns === "object" ? patterns : {};
  const pick = (key) =>
    includeConfigRules && Array.isArray(raw[key]) ? raw[key] : [];

  const keywords = [];
  for (const x of pick("keywords")) {
    if (!x || typeof x !== "object") continue;
    const value = String(x.value ?? "").trim();
    if (value) keywords.push({ value, category: sanitizeCategory(x.category) });
  }

  const regex = BUILTIN_SECRETS.map(compileRule);
  const errors = [];
  for (const [index, x] of pick("regex").entries()) {
    if (!x || typeof x !== "object") continue;
    const pattern = String(x.pattern ?? "").trim();
    if (!pattern) continue;
    const peeled = peelInlineFlags(
      pattern,
      typeof x.flags === "string" ? x.flags : "",
    );
    try {
      regex.push(
        compileRule({ ...peeled, category: sanitizeCategory(x.category) }),
      );
    } catch {
      // RegExp errors can include the entire private pattern.
      errors.push(`invalid patterns.regex[${index}]`);
    }
  }

  const exclude = new Set(
    (Array.isArray(raw.exclude) ? raw.exclude : []).map((x) => String(x ?? "")),
  );
  return { keywords, regex, exclude, errors };
}

// ============================================================================
// PlaceholderSession
// ============================================================================

export function getPlaceholderRegex(prefix) {
  const escaped = String(prefix).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // The category is lazy. Thus two adjacent placeholders do not match as one.
  return new RegExp(
    `${escaped}[A-Za-z0-9_]+?_[a-f0-9A-F]{12}(?:_\\d+)?__`,
    "g",
  );
}

export class PlaceholderSession {
  constructor({ prefix, ttlMs, maxMappings, secret }) {
    this.prefix = prefix;
    this.ttlMs = ttlMs;
    this.maxMappings = maxMappings;
    this.secret = secret ?? randomBytes(32);
    this.forward = new Map();
    this.created = new Map();
    this.dirty = false;
  }

  static fromJSON(data, options) {
    const s = new PlaceholderSession({
      ...options,
      secret: Buffer.from(String(data?.secret ?? ""), "base64"),
    });
    if (s.secret.length !== 32) s.secret = randomBytes(32);
    for (const [placeholder, original, createdAt] of data?.entries ?? []) {
      s.set(placeholder, original, createdAt);
    }
    s.dirty = false;
    return s;
  }

  toJSON() {
    return {
      v: 1,
      secret: Buffer.from(this.secret).toString("base64"),
      entries: [...this.forward].map(([ph, orig]) => [
        ph,
        orig,
        this.created.get(ph),
      ]),
    };
  }

  set(placeholder, original, createdAt) {
    this.forward.set(placeholder, original);
    this.created.set(placeholder, createdAt);
    this.dirty = true;
  }

  remove(placeholder) {
    this.forward.delete(placeholder);
    this.created.delete(placeholder);
    this.dirty = true;
  }

  cleanup(now = Date.now()) {
    if (!Number.isFinite(this.ttlMs) || this.ttlMs <= 0) return;
    for (const [placeholder, createdAt] of this.created) {
      if (now - createdAt > this.ttlMs) this.remove(placeholder);
    }
  }

  evictOldest() {
    let oldest = "";
    let oldestTime = Infinity;
    for (const [placeholder, createdAt] of this.created) {
      if (createdAt >= oldestTime) continue;
      oldestTime = createdAt;
      oldest = placeholder;
    }
    if (oldest) this.remove(oldest);
  }

  lookup(placeholder) {
    return this.forward.get(placeholder);
  }

  // The placeholder depends on the value and on its place (key). Thus the same value
  // at two places gets two placeholders, and the same place gets the same placeholder
  // again. The model cannot see that two placeholders have the same value.
  placeholderBase(original, category, key) {
    const hash12 = createHmac("sha256", this.secret)
      .update(`${key}\0${original}`)
      .digest("hex")
      .slice(0, 12);
    return `${this.prefix}${sanitizeCategory(category)}_${hash12}`;
  }

  getOrCreatePlaceholder(original, category, key = "") {
    const base = this.placeholderBase(original, category, key);
    // On a hash12 collision, add a _N suffix.
    for (let i = 1; ; i++) {
      const candidate = i === 1 ? `${base}__` : `${base}_${i}__`;
      const prev = this.forward.get(candidate);
      if (prev === original) return candidate;
      if (prev !== undefined) continue;

      // The caller runs cleanup() once for each call. A cleanup here for each new
      // entry costs O(entries) each time.
      const now = Date.now();
      while (this.maxMappings > 0 && this.forward.size >= this.maxMappings) {
        this.evictOldest();
      }
      this.set(candidate, original, now);
      return candidate;
    }
  }
}

// ============================================================================
// Redact and restore
// ============================================================================

// Covered text is kept as one flag for each character. Thus each check and each
// update costs only the length of the match, not the count of earlier matches.
function uncoveredRuns(start, end, covered) {
  const out = [];
  let runStart = -1;
  for (let i = start; i < end; i++) {
    if (covered[i]) {
      if (runStart !== -1) out.push({ start: runStart, end: i });
      runStart = -1;
    } else if (runStart === -1) runStart = i;
  }
  if (runStart !== -1) out.push({ start: runStart, end });
  return out;
}

// ctx.source names where the text comes from, for example a tool and its input.
// ctx.counts counts each value, so the Nth copy of a value in one source always gets
// the same placeholder. Share one ctx for all the strings of one source.
export function newRedactContext(source = "") {
  return { source: String(source), counts: new Map() };
}

export function redactText(input, patterns, session, ctx = newRedactContext()) {
  const text = omitInternalValues(
    omitPrivateDocuments(String(input ?? "")), ctx.masterBody, session.secret.toString("base64"),
  );
  if (!text) return { text, matches: [] };

  const found = [];
  for (const rule of patterns.keywords) {
    for (let idx = 0; ;) {
      const pos = text.indexOf(rule.value, idx);
      if (pos === -1) break;
      idx = pos + rule.value.length;
      if (patterns.exclude.has(rule.value)) continue;
      found.push({ start: pos, end: idx, category: rule.category });
    }
  }
  for (const rule of patterns.regex) {
    rule.re.lastIndex = 0;
    for (const m of text.matchAll(rule.re)) {
      if (!m[0] || patterns.exclude.has(m[0]) || rule.skipMatch?.(m)) continue;
      found.push({
        start: m.index,
        end: m.index + m[0].length,
        category: rule.category,
      });
    }
  }
  if (found.length === 0) return { text, matches: [] };

  // Rightmost first. At the same start, the longer match first.
  found.sort((a, b) => b.start - a.start || b.end - a.end);

  // Existing placeholders are already covered, so no rule redacts them again.
  const covered = new Uint8Array(text.length);
  // nextPlaceholder[i] is the start of the first existing placeholder at or after i.
  const nextPlaceholder = new Int32Array(text.length + 1).fill(text.length);
  for (const ph of text.matchAll(getPlaceholderRegex(session.prefix))) {
    covered.fill(1, ph.index, ph.index + ph[0].length);
  }
  for (let i = text.length - 1; i >= 0; i--) {
    nextPlaceholder[i] = covered[i] ? i : nextPlaceholder[i + 1];
  }
  coverNotices(text, covered);
  const planned = [];
  for (const m of found) {
    // A match stops at an existing placeholder. The text after the placeholder is
    // not part of the masked value, for example ";host=db" after a masked password.
    const end = Math.min(m.end, nextPlaceholder[m.start]);
    for (const seg of uncoveredRuns(m.start, end, covered)) {
      planned.push({
        ...seg,
        original: text.slice(seg.start, seg.end),
        category: m.category,
      });
      covered.fill(1, seg.start, seg.end);
    }
  }

  // Count copies from left to right, so the count does not depend on rule order.
  planned.sort((a, b) => a.start - b.start);
  for (const m of planned) {
    const n = (ctx.counts.get(m.original) ?? 0) + 1;
    ctx.counts.set(m.original, n);
    m.placeholder = session.getOrCreatePlaceholder(
      m.original,
      m.category,
      `${ctx.source}\0${n}`,
    );
  }

  const parts = [];
  let tail = text.length;
  for (let i = planned.length - 1; i >= 0; i--) {
    const m = planned[i];
    parts.push(text.slice(m.end, tail), m.placeholder);
    tail = m.start;
  }
  parts.push(text.slice(0, tail));
  return { text: parts.reverse().join(""), matches: planned };
}

export function restoreText(input, session) {
  const text = String(input ?? "");
  if (!text) return text;
  const re = getPlaceholderRegex(session.prefix);
  // Repeat, because a restored value can contain a placeholder.
  let out = text;
  for (let i = 0; i < 5; i++) {
    const next = out.replace(re, (ph) => session.lookup(ph) ?? ph);
    if (next === out) break;
    out = next;
  }
  return out;
}

// Returns the placeholders in the text that the session does not know.
// A placeholder with the old prefix is always unknown. It is never restored.
export function findUnknownPlaceholders(input, session) {
  const text = String(input ?? "");
  const unknown = new Set();
  for (const m of text.matchAll(getPlaceholderRegex(session.prefix))) {
    if (session.lookup(m[0]) === undefined) unknown.add(m[0]);
  }
  if (session.prefix !== LEGACY_PREFIX) {
    for (const m of text.matchAll(getPlaceholderRegex(LEGACY_PREFIX))) {
      unknown.add(m[0]);
    }
  }
  return [...unknown];
}

export function unknownPlaceholderReason(unknown) {
  return (
    `secretmask: unknown placeholder ${unknown.slice(0, 3).join(", ")}. ` +
    "The mapping expired or comes from another session. " +
    "Read the source again to get a new placeholder."
  );
}

// Applies fn to each string in a JSON-like value. Returns a new value; the input does
// not change.
export function mapStrings(value, fn, hidePrivate = false) {
  if (typeof value === "string") return fn(value);
  if (value && typeof value === "object") {
    const array = Array.isArray(value);
    const proto = Object.getPrototypeOf(value);
    if (!array && proto !== Object.prototype && proto !== null) return value;
    const hidden = hidePrivate && privateDocument(value);
    if (hidden) return hidden;
    if (array) return value.map((v) => mapStrings(v, fn, hidePrivate));
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = mapStrings(v, fn, hidePrivate);
    return out;
  }
  return value;
}

export function redactDeep(value, patterns, session, source = "", masterBody) {
  const ctx = newRedactContext(source);
  ctx.masterBody = masterBody;
  return mapStrings(value, (s) => redactText(s, patterns, session, ctx).text, true);
}

export function restoreDeep(value, session) {
  return mapStrings(value, (s) => restoreText(s, session));
}
