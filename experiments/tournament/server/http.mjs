// SPDX-License-Identifier: AGPL-3.0-only
// What the small apps behind this server share: answers with strict headers,
// request bodies with a limit, rate limits per address, secret keys and live
// streams (server-sent events). Plain Node, no dependencies.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const token = (bytes) => randomBytes(bytes).toString("base64url");
export const hash = (s) => createHash("sha256").update(s).digest();
/** One JSON line per event. IDs only: never names, texts or keys. */
export const log = (msg, fields = {}) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...fields }));

// --- keys ---------------------------------------------------------------------

/** Is this the leaders' key? Only its hash is stored. */
export function keyOk(keyHash, key) {
  if (typeof key !== "string" || key.length < 16 || key.length > 64) return false;
  return timingSafeEqual(hash(key), keyHash);
}

/**
 * A key for one part of what the leaders' key opens (`label`, such as
 * "team:t1"): nothing to store, and only leaders can make links.
 */
export const derivedKey = (keyHash, label) =>
  createHmac("sha256", keyHash).update(label).digest("base64url").slice(0, 22);

export function derivedKeyOk(keyHash, label, key) {
  if (typeof key !== "string") return false;
  const expected = Buffer.from(derivedKey(keyHash, label));
  const given = Buffer.from(key);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// --- rate limits (per client address, in memory) --------------------------------

const buckets = new Map();
export function allow(kind, ip, limit, windowMs) {
  const key = kind + " " + ip;
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || now - b.start > windowMs) {
    buckets.set(key, { start: now, count: 1 });
    return true;
  }
  b.count++;
  return b.count <= limit;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (now - b.start > 3600_000) buckets.delete(k);
}, 600_000).unref();

// Behind Caddy the client is the first X-Forwarded-For entry Caddy sets.
export const clientIp = (req) =>
  (process.env.TRUST_PROXY === "1" &&
    String(req.headers["x-forwarded-for"] ?? "")
      .split(",")[0]
      .trim()) ||
  req.socket.remoteAddress ||
  "?";

// --- answers --------------------------------------------------------------------

export const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

export function send(res, status, body, type = "application/json; charset=utf-8", extra = {}) {
  const data = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    "content-type": type,
    "cache-control": "no-store",
    ...SECURITY_HEADERS,
    ...extra,
  });
  res.end(data);
}
export const problem = (res, status, title) =>
  send(res, status, { title, status }, "application/problem+json");

// --- request bodies ---------------------------------------------------------------

const refused = (status, title) => Object.assign(new Error(title), { status });

/** The whole body, at most `max` bytes. */
export function readBytes(req, max) {
  return new Promise((resolve, reject) => {
    // Known to be too large: answer at once, without receiving it.
    if (Number(req.headers["content-length"]) > max) return reject(refused(413, "too large"));
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > max) {
        reject(refused(413, "too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    // The sender went away: nobody to answer, and nothing wrong here.
    req.on("error", () => reject(refused(400, "interrupted")));
  });
}

/** A JSON object from bytes. */
export function parseObject(bytes) {
  let v;
  try {
    v = JSON.parse(bytes.toString("utf8") || "null");
  } catch {
    throw refused(400, "bad json");
  }
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw refused(400, "bad json");
  return v;
}

// --- live streams --------------------------------------------------------------------

/** Starts a stream of server-sent events; a ping now and then keeps it open on the way. */
export function openStream(req, res, onClose) {
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-store",
    "x-accel-buffering": "no",
    ...SECURITY_HEADERS,
  });
  const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
  req.on("close", () => {
    clearInterval(ping);
    onClose();
  });
}
