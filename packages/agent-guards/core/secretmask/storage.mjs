// Persistent command-hook state. Neither the master key nor the session's
// placeholder-generation key is part of the public envelope.
import * as fs from "node:fs";
import path from "node:path";
import {
  createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes,
} from "node:crypto";
import { masterKeyFile } from "../paths.mjs";
import { PlaceholderSession } from "./engine.mjs";
import { isMapping, KEY_PREFIX, omitInternalValues, PAYLOAD_PREFIX, SESSION_FORMAT } from "./documents.mjs";

export const legacyName = /^[0-9a-f]{32}\.json$/;
export const encryptedName = /^[0-9a-f]{32}\.v2\.[0-9a-f]{32}\.json$/;
const digest = (value) => createHash("sha256").update(value).digest("hex").slice(0, 32);
const invalid = () => { throw new Error("Invalid SecretMask state"); };

// Reject links and special files. Only a genuinely missing file permits creation.
function readFile(file, privateMode = false) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.uid !== process.getuid() ||
      (privateMode && ((stat.mode & 0o077) || !(stat.mode & 0o400)))) invalid();
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    return fs.readFileSync(fd, "utf8");
  } finally {
    fs.closeSync(fd);
  }
}

// Stage complete data in the same directory. linkSync publishes a new key
// without replacing another creator's key, even across different sessions.
function publish(file, text, replace) {
  const tmp = file + "." + randomBytes(12).toString("hex") + ".tmp";
  const fd = fs.openSync(tmp, "wx", 0o600);
  try {
    try {
      fs.writeFileSync(fd, text);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (replace) fs.renameSync(tmp, file);
    else fs.linkSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

export function readMasterKey() {
  const file = masterKeyFile();
  const text = readFile(file, true);
  if (text === null) return null;
  const [encoded, id] = text.trimEnd().split(".");
  if (!encoded.startsWith(KEY_PREFIX) || encoded.length !== KEY_PREFIX.length + 43) invalid();
  const body = encoded.slice(KEY_PREFIX.length);
  const bytes = Buffer.from(body, "base64url");
  if (bytes.length !== 32 || bytes.toString("base64url") !== body ||
      id !== digest(bytes) || text.trimEnd() !== encoded + "." + id) invalid();
  return { bytes, body, id, created: false };
}

export function ensureMasterKey() {
  const current = readMasterKey();
  if (current) return current;
  const file = masterKeyFile();
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) invalid();
  const key = randomBytes(32);
  let created = false;
  try {
    publish(file, KEY_PREFIX + key.toString("base64url") + "." + digest(key) + "\n", false);
    created = true;
  } catch (err) {
    if (err.code !== "EEXIST") throw err;
  }
  const winner = readMasterKey();
  if (!winner) invalid();
  return { ...winner, created };
}

export function sessionPaths(dir, sessionKey, master) {
  const id = digest(String(sessionKey));
  const legacy = path.join(dir, id + ".json");
  const file = path.join(dir, id + ".v2." + master.id + ".json");
  return { id, legacy, file };
}

function cipherParams(master, id) {
  const aad = Buffer.from(SESSION_FORMAT + ":2:" + id);
  const key = hkdfSync("sha256", master.bytes, Buffer.from(id, "hex"), aad, 32);
  return { aad, key };
}

function encrypt(session, master, id) {
  const { key, aad } = cipherParams(master, id);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(aad);
  const data = cipher.update(JSON.stringify(session.toJSON()), "utf8");
  const last = cipher.final();
  const packed = Buffer.concat([nonce, cipher.getAuthTag(), data, last]);
  return JSON.stringify({
    format: SESSION_FORMAT, v: 2, payload: PAYLOAD_PREFIX + packed.toString("base64url"),
  });
}

function decrypt(text, master, id) {
  const envelope = JSON.parse(text);
  if (envelope.format !== SESSION_FORMAT || envelope.v !== 2 ||
      !envelope.payload?.startsWith(PAYLOAD_PREFIX)) invalid();
  const body = envelope.payload.slice(PAYLOAD_PREFIX.length);
  const packed = Buffer.from(body, "base64url");
  if (packed.length <= 28 || packed.toString("base64url") !== body) invalid();
  const { key, aad } = cipherParams(master, id);
  const decipher = createDecipheriv("aes-256-gcm", key, packed.subarray(0, 12));
  decipher.setAAD(aad);
  decipher.setAuthTag(packed.subarray(12, 28));
  const data = decipher.update(packed.subarray(28));
  decipher.final(); // Authenticate before parsing or using any plaintext.
  return JSON.parse(data.toString("utf8"));
}

function validate(data, master) {
  if (data.v !== 1 || typeof data.secret !== "string" || !Array.isArray(data.entries)) invalid();
  const secret = Buffer.from(data.secret, "base64");
  if (secret.length !== 32 || secret.toString("base64") !== data.secret) invalid();
  for (const entry of data.entries) {
    if (!isMapping(entry) || omitInternalValues(entry[1], master.body, data.secret) !== entry[1]) invalid();
  }
  return data;
}

// An old installation can re-create v1 after an upgrade. Never resurrect it
// after key loss. The previous encrypted generation stays until normal expiry.
export function hasPreviousGeneration({ file, id }) {
  return fs.readdirSync(path.dirname(file)).some((name) =>
    name !== path.basename(file) && name.startsWith(id + ".") && encryptedName.test(name));
}

export function readState(paths, master, options) {
  const { file, legacy, id } = paths;
  const text = readFile(file, true);
  if (text !== null) {
    const data = validate(decrypt(text, master, id), master);
    return { session: PlaceholderSession.fromJSON(data, options) };
  }
  const oldGeneration = hasPreviousGeneration(paths);
  const old = oldGeneration ? null : readFile(legacy);
  if (old !== null) {
    const data = validate(JSON.parse(old), master);
    return { session: PlaceholderSession.fromJSON(data, options), migrate: true };
  }
  return { session: new PlaceholderSession(options), fresh: true, reset: oldGeneration };
}

export function saveState(paths, master, session, migrate) {
  const { file, legacy, id } = paths;
  if (readMasterKey()?.id !== master.id) invalid();
  const text = encrypt(session, master, id);
  publish(file, text, true);
  if (migrate) {
    const saved = readFile(file, true);
    if (saved !== text || readMasterKey()?.id !== master.id) invalid();
    validate(decrypt(saved, master, id), master);
    fs.unlinkSync(legacy);
  }
}
