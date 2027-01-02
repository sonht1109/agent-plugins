import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { masterKeyFile, stateDir } from "../../core/paths.mjs";
import { buildPatternSet, normalizeConfig, PlaceholderSession, redactDeep } from "../../core/secretmask/engine.mjs";
import { handlePostToolUse, handlePreToolUse, loadSession, sourceOf } from "../../core/secretmask/hook.mjs";
import { readMasterKey } from "../../core/secretmask/storage.mjs";

const raw = { session_id: "recovery" };
const identity = "session:recovery";
const id = createHash("sha256").update(identity).digest("hex").slice(0, 32);
const value = "synthetic-password-🧪";
const sample = "DB_PASSWORD=" + value;
const saved = { ...process.env };
let dir, key, legacy, tmp, warnings;
const warn = (message) => warnings.push(message);
const post = (text = sample, request = raw) => handlePostToolUse(request, text, warn)?.output;
const pre = (text, request = raw) => handlePreToolUse(request, { text }, warn);
const sessions = () => fs.readdirSync(dir).filter((name) => name.endsWith(".json")).map((name) => path.join(dir, name));

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "guard-storage-"));
  process.env.XDG_DATA_HOME = path.join(tmp, "data");
  process.env.SECRETMASK_STATE_DIR = path.join(tmp, "sessions");
  process.env.SECRETMASK_CONFIG = path.join(tmp, "config.json");
  fs.writeFileSync(process.env.SECRETMASK_CONFIG, "{}");
  dir = stateDir();
  key = masterKeyFile();
  legacy = path.join(dir, id + ".json");
  warnings = [];
});

afterEach(() => {
  for (const name of ["XDG_DATA_HOME", "SECRETMASK_STATE_DIR", "SECRETMASK_CONFIG"]) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

function seedLegacy() {
  fs.mkdirSync(dir, { recursive: true });
  const original = new PlaceholderSession(normalizeConfig({}));
  const masked = redactDeep(sample, buildPatternSet({}), original, sourceOf(raw));
  fs.writeFileSync(legacy, JSON.stringify(original), { mode: 0o600 });
  return { masked, data: original.toJSON() };
}

test("first use encrypts all sensitive fields and reuse preserves placeholders", () => {
  const masked = post();
  const [file] = sessions();
  assert.equal(fs.statSync(key).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(key)).mode & 0o777, 0o700);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const json = fs.readFileSync(file, "utf8");
  assert.ok(!json.includes(value) && !json.includes(masked.split("=")[1]));
  const outer = JSON.parse(json);
  assert.deepEqual(Object.keys(outer), ["format", "v", "payload"]);
  assert.equal(outer.v, 2);
  assert.match(outer.payload, /^smk2d_/);
  assert.equal(post(), masked);
  assert.equal(pre(masked).input.text, sample);
  post("DB_PASSWORD=second-synthetic-value");
  assert.notEqual(fs.readFileSync(file, "utf8"), json);
  assert.equal(pre(masked).input.text, sample);
  assert.deepEqual(warnings, []);
});

test("deleting the key mid-session resets once without overwriting old state", () => {
  const old = post();
  const [first] = sessions();
  const before = fs.readFileSync(first);
  fs.unlinkSync(key);
  assert.match(pre(old).deny, /unknown placeholder.*Read the source again/);
  assert.equal(sessions().length, 2);
  assert.ok(fs.existsSync(key));
  assert.match(warnings.join(" "), /Master key changed/);
  const fresh = post();
  assert.notEqual(old, fresh);
  assert.equal(pre(fresh).input.text, sample);
  assert.match(pre(old).deny, /unknown placeholder/);
  assert.deepEqual(fs.readFileSync(first), before);
  assert.equal(sessions().length, 2);
  assert.equal(warnings.length, 1);
});

test("old generations expire on normal sweep, and zero TTL retains them", () => {
  post();
  const [first] = sessions();
  fs.utimesSync(first, 1, 1);
  fs.writeFileSync(process.env.SECRETMASK_CONFIG, JSON.stringify({ session: { ttl: "0s" } }));
  fs.unlinkSync(key);
  const next = post();
  assert.ok(fs.existsSync(first));
  assert.equal(pre(next).input.text, sample);
  fs.writeFileSync(process.env.SECRETMASK_CONFIG, "{}");
  post(sample, { session_id: "another" });
  assert.ok(!fs.existsSync(first));
});

test("key loss rejects stale placeholders even when ordinary unknowns are permitted", () => {
  fs.writeFileSync(process.env.SECRETMASK_CONFIG, JSON.stringify({ block_unknown_placeholders: false }));
  const old = post();
  assert.equal(pre(old, { session_id: "other" }), null);
  fs.unlinkSync(key);
  assert.equal(pre("unrelated"), null);
  assert.match(pre(old).deny, /unknown placeholder/);
  assert.equal(pre(post()).input.text, sample);
});

test("a damaged, unreadable or linked key is never replaced and state stays intact", () => {
  const masked = post();
  const [file] = sessions();
  const original = fs.readFileSync(file);
  const goodKey = fs.readFileSync(key);
  const check = () => {
    assert.ok(!post().includes(value));
    assert.match(pre(masked).deny, /cannot restore/);
    assert.deepEqual(fs.readFileSync(file), original);
    assert.equal(sessions().length, 1);
    assert.ok(!warnings.join(" ").includes(value));
  };
  fs.writeFileSync(key, "invalid-test-key");
  check();
  assert.equal(fs.readFileSync(key, "utf8"), "invalid-test-key");
  fs.writeFileSync(key, goodKey);
  fs.chmodSync(key, 0);
  check();
  fs.chmodSync(key, 0o600);
  assert.equal(pre(masked).input.text, sample);
  fs.unlinkSync(key);
  fs.symlinkSync(path.join(tmp, "nonexistent"), key);
  check();
  assert.ok(fs.lstatSync(key).isSymbolicLink());
});

test("tampered or swapped state cannot be restored or overwritten", () => {
  const masked = post();
  const [file] = sessions();
  post(sample, { session_id: "other" });
  const other = sessions().find((name) => name !== file);
  const record = JSON.parse(fs.readFileSync(file, "utf8"));
  record.payload = record.payload.slice(0, -5) + (record.payload.at(-5) === "A" ? "B" : "A") + record.payload.slice(-4);
  for (const text of [JSON.stringify(record), fs.readFileSync(other, "utf8"), "{broken"]) {
    fs.writeFileSync(file, text);
    assert.match(pre(masked).deny, /cannot restore/);
    assert.ok(!post().includes(value));
    assert.equal(fs.readFileSync(file, "utf8"), text);
  }
});

test("a verified migration preserves live placeholders and never reimports v1", () => {
  const { masked, data } = seedLegacy();
  assert.equal(pre(masked).input.text, sample);
  assert.equal(post(), masked);
  assert.ok(!fs.existsSync(legacy));
  const session = loadSession(identity, normalizeConfig({}));
  assert.deepEqual(session.toJSON(), data);
  const stale = seedLegacy();
  assert.match(pre(stale.masked).deny, /unknown placeholder/);
  fs.unlinkSync(key);
  assert.match(pre(stale.masked).deny, /unknown placeholder/);
  assert.ok(fs.existsSync(legacy));
});

test("a malformed legacy file is preserved without writing new plaintext", () => {
  const { masked } = seedLegacy();
  fs.writeFileSync(legacy, "invalid fixture");
  assert.match(pre(masked).deny, /cannot restore/);
  assert.ok(!post().includes(value));
  assert.equal(fs.readFileSync(legacy, "utf8"), "invalid fixture");
  assert.deepEqual(sessions(), [legacy]);
});

test("interrupted migration preserves the plaintext source until read-back succeeds", () => {
  const { masked } = seedLegacy();
  const original = fs.readFileSync(legacy);
  const rename = fs.renameSync;
  try {
    fs.renameSync = (from, to) => {
      rename(from, to);
      if (String(to).includes(".v2.")) throw new Error("interrupted before verification");
    };
    syncBuiltinESMExports();
    assert.match(pre(masked).deny, /cannot restore/);
  } finally {
    fs.renameSync = rename;
    syncBuiltinESMExports();
  }
  assert.deepEqual(fs.readFileSync(legacy), original);
  assert.equal(pre(masked).input.text, sample);
  assert.equal(sessions().length, 2);
});

test("a failed encrypted write leaves the previous session intact", () => {
  const old = post();
  const [file] = sessions();
  const before = fs.readFileSync(file);
  const rename = fs.renameSync;
  try {
    fs.renameSync = () => { throw new Error("synthetic write failure"); };
    syncBuiltinESMExports();
    assert.ok(!post("DB_PASSWORD=another-fixture").includes("another-fixture"));
    assert.match(warnings.join(" "), /Cannot save encrypted session/);
  } finally {
    fs.renameSync = rename;
    syncBuiltinESMExports();
  }
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal(fs.readdirSync(dir).length, 1);
  assert.equal(pre(old).input.text, sample);
});

test("key, encrypted payload and active generation secret are never restorable", () => {
  post();
  const master = readMasterKey();
  const file = sessions()[0];
  const session = loadSession(identity, normalizeConfig({}));
  const before = fs.readFileSync(file, "utf8");
  const encoded = JSON.parse(before).payload;
  const marked = fs.readFileSync(key, "utf8").trim();
  const secret = session.toJSON().secret;
  fs.writeFileSync(process.env.SECRETMASK_CONFIG, JSON.stringify({
    enabled: false, patterns: { exclude: [marked, encoded, master.body, secret] },
  }));
  for (const text of [marked, master.body, secret, encoded]) {
    assert.equal(post(text), "[SecretMask session data omitted]");
    assert.equal(post("prefix " + text + " end"), "prefix [SecretMask session data omitted] end");
  }
  assert.equal(fs.readFileSync(file, "utf8"), before);
});

test("lock errors mask without writing state, stale lock directories are reclaimed", () => {
  const masked = post();
  const lock = legacy + ".lock";
  fs.mkdirSync(lock);
  fs.utimesSync(lock, 1, 1);
  assert.equal(pre(masked).input.text, sample);
  assert.ok(!fs.existsSync(lock));
  const [file] = sessions();
  const before = fs.readFileSync(file);
  fs.writeFileSync(lock, "occupied");
  fs.utimesSync(lock, 1, 1);
  assert.match(pre(masked).deny, /cannot restore/);
  assert.ok(!post("DB_PASSWORD=other-test-value").includes("other-test-value"));
  assert.deepEqual(fs.readFileSync(file), before);
});

function childPost(i) {
  const script = path.resolve(import.meta.dirname, "../../adapters/claude/secretmask.mjs");
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [script, "post"]);
    const original = "DB_PASSWORD=" + "parallel-fixture-" + i;
    let output = "";
    proc.stdout.on("data", (chunk) => { output += chunk; });
    proc.on("error", reject);
    proc.on("close", (code) => {
      try {
        assert.equal(code, 0);
        const masked = JSON.parse(output).hookSpecificOutput.updatedToolOutput.stdout;
        resolve({ masked, original });
      } catch (err) { reject(err); }
    });
    proc.stdin.end(JSON.stringify({ ...raw, tool_response: { stdout: original } }));
  });
}

test("parallel hooks agree on one key during migration and one new key after deletion", async () => {
  const { masked } = seedLegacy();
  for (let round = 0; round < 2; round++) {
    if (round) fs.unlinkSync(key);
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => childPost(i)));
    for (const item of results) assert.equal(pre(item.masked).input.text, item.original);
    if (!round) assert.equal(pre(masked).input.text, sample);
    else assert.match(pre(masked).deny, /unknown placeholder/);
    assert.equal(fs.readdirSync(dir).length, round + 1);
    assert.deepEqual(fs.readdirSync(path.dirname(key)), ["master.key"]);
  }
});
