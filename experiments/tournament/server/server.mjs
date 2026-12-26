// SPDX-License-Identifier: AGPL-3.0-only
// A small standalone server for the shared tournament page: no accounts, no
// dependencies. A tournament has secret links (keys in the URL's #fragment,
// so they never reach logs): the leaders' link sees and changes everything;
// each team's link (a QR code on the leaders' page) reports that team's
// matches and renames it; the plain link watches. Teams and watchers never
// receive the ranking list (t/private). The documents (see shared.js) are
// kept in memory, written to one file per tournament, and sent to every
// open page over server-sent events, filtered by who is asking.
// Tournaments untouched for RETENTION_DAYS are deleted.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const env = process.env;
const PORT = Number(env.PORT ?? 8080);
const DATA_DIR = env.DATA_DIR ?? "./data";
const RETENTION_DAYS = Number(env.RETENTION_DAYS ?? 30);
const MAX_TOURNAMENTS = Number(env.MAX_TOURNAMENTS ?? 5000);
const MAX_DOCS = 2000;
const MAX_BODY = 256 * 1024;
const CREATE_PER_HOUR = Number(env.CREATE_PER_HOUR ?? 30);
const WRITES_PER_MINUTE = Number(env.WRITES_PER_MINUTE ?? 600);

const here = fileURLToPath(new URL(".", import.meta.url));
const APP_DIR = env.APP_DIR ?? join(here, "..");

const ID = /^[A-Za-z0-9_-]{16,32}$/;
const TEAM = /^t\d{1,3}$/;
const DOC_PATH =
  /^(t\/(state|clock|private|logo)|(?:names|pictures)\/t\d{1,3}|scores\/[A-Za-z0-9_-]{1,40}~[A-Za-z0-9_-]{1,20}~t\d{1,3}~t\d{1,3})$/;

/** id -> { keyHash, docs: {path: body}, touched, clients: Set<res>, dirty } */
const tournaments = new Map();

const token = (bytes) => randomBytes(bytes).toString("base64url");
const hash = (s) => createHash("sha256").update(s).digest();
const log = (msg, fields = {}) =>
  console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...fields }));

// --- storage ----------------------------------------------------------------

mkdirSync(DATA_DIR, { recursive: true });
for (const file of readdirSync(DATA_DIR)) {
  if (!file.endsWith(".json")) continue;
  try {
    const v = JSON.parse(readFileSync(join(DATA_DIR, file), "utf8"));
    tournaments.set(file.slice(0, -5), {
      keyHash: Buffer.from(v.keyHash, "base64"),
      docs: v.docs ?? {},
      touched: v.touched ?? Date.now(),
      clients: new Set(),
      dirty: false,
    });
  } catch (e) {
    log("skipped unreadable file", { file, error: String(e) });
  }
}
log("loaded", { tournaments: tournaments.size });

function persist(id) {
  const t = tournaments.get(id);
  if (!t || !t.dirty) return;
  t.dirty = false;
  const file = join(DATA_DIR, id + ".json");
  const body = JSON.stringify({
    keyHash: t.keyHash.toString("base64"),
    docs: t.docs,
    touched: t.touched,
  });
  writeFileSync(file + ".tmp", body);
  renameSync(file + ".tmp", file);
}

const flushTimer = setInterval(() => {
  for (const id of tournaments.keys()) persist(id);
}, 1000);

function prune() {
  const limit = Date.now() - RETENTION_DAYS * 86400_000;
  for (const [id, t] of tournaments) {
    if (t.touched < limit && t.clients.size === 0) {
      tournaments.delete(id);
      rmSync(join(DATA_DIR, id + ".json"), { force: true });
      log("deleted after retention", { id });
    }
  }
}
const pruneTimer = setInterval(prune, 3600_000);
prune();

// --- rate limits (per client address, in memory) -----------------------------

const buckets = new Map();
function allow(kind, ip, limit, windowMs) {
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
const bucketTimer = setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (now - b.start > 3600_000) buckets.delete(k);
}, 600_000);

// Behind Caddy the client is the first X-Forwarded-For entry Caddy sets.
const clientIp = (req) =>
  (env.TRUST_PROXY === "1" &&
    String(req.headers["x-forwarded-for"] ?? "")
      .split(",")[0]
      .trim()) ||
  req.socket.remoteAddress ||
  "?";

// --- HTTP ---------------------------------------------------------------------

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

function send(res, status, body, type = "application/json; charset=utf-8", extra = {}) {
  const data = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    "content-type": type,
    "cache-control": "no-store",
    ...SECURITY_HEADERS,
    ...extra,
  });
  res.end(data);
}
const problem = (res, status, title) =>
  send(res, status, { title, status }, "application/problem+json");

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error("too large"), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString("utf8") || "null");
        if (v === null || typeof v !== "object" || Array.isArray(v))
          throw new Error("not an object");
        resolve(v);
      } catch {
        reject(Object.assign(new Error("bad json"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function keyOk(t, key) {
  if (typeof key !== "string" || key.length < 16 || key.length > 64) return false;
  return timingSafeEqual(hash(key), t.keyHash);
}

/** A team's key, derived from the leaders' key: nothing to store, and only leaders can make links. */
const teamKey = (t, team) =>
  createHmac("sha256", t.keyHash)
    .update("team:" + team)
    .digest("base64url")
    .slice(0, 22);

/**
 * Who is asking. Leaders send the tournament's key (x-edit-key), a team its
 * "<team>.<key>" (x-team-key); anyone else watches.
 */
function roleOf(t, req) {
  if (keyOk(t, req.headers["x-edit-key"])) return { role: "leader" };
  const [team, key] = String(req.headers["x-team-key"] ?? "").split(".");
  if (TEAM.test(team ?? "") && typeof key === "string" && key.length === 22) {
    const expected = Buffer.from(teamKey(t, team));
    const given = Buffer.from(key);
    if (given.length === expected.length && timingSafeEqual(given, expected))
      return { role: "team", team };
  }
  return { role: "viewer" };
}

const LOGO = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_LOGO = 200_000;

/** Bodies the server checks whoever writes them. */
function validBody(path, body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return false;
  if (path === "t/logo" || path.startsWith("pictures/"))
    return (
      body.dataUrl === null ||
      (typeof body.dataUrl === "string" &&
        body.dataUrl.length <= MAX_LOGO &&
        LOGO.test(body.dataUrl))
    );
  return true;
}

/** A team's own members, alphabetically: what it may see of the leaders' document. */
function membersView(body, team) {
  const own = Array.isArray(body?.teams) ? body.teams.find((x) => x?.id === team) : undefined;
  const members = (Array.isArray(own?.players) ? own.players : [])
    .map((p) => p?.name)
    .filter((n) => typeof n === "string")
    .sort((a, b) => a.localeCompare(b, "sv", { numeric: true }));
  return { team: { id: team, members } };
}

const PRIVATE_STATE_FIELDS = ["playersText", "teamSize", "teamCount", "seed"];

/** What someone who is not a leader may see of a document; undefined hides it. */
function visible(who, path, body) {
  if (who.role === "leader") return body;
  if (path === "t/private") return who.role === "team" ? membersView(body, who.team) : undefined;
  // Pictures of teams (often children): for leaders and teams, not for everyone with the plain link.
  if (path.startsWith("pictures/") && who.role !== "team") return undefined;
  if (path === "t/state" && body) {
    // Never the ranking list, even if a page put it in the public document.
    const copy = { ...body };
    for (const f of PRIVATE_STATE_FIELDS) delete copy[f];
    if (Array.isArray(copy.teams))
      copy.teams = copy.teams.map((x) => ({ id: x?.id, name: x?.name, rank: x?.rank }));
    return copy;
  }
  return body;
}

/**
 * May `who` write this document? Teams: their own name, picture and matches'
 * results. A result that a leader has locked is changed by nobody until a
 * leader unlocks it (locked: false).
 */
function mayWrite(t, who, path, body) {
  const locked = path.startsWith("scores/") && t.docs[path]?.locked === true;
  if (who.role === "leader") return !locked || typeof body.locked === "boolean";
  if (who.role !== "team") return false;
  if (path.startsWith("names/")) {
    return (
      path === "names/" + who.team &&
      body.kind === "name" &&
      body.team === who.team &&
      typeof body.name === "string" &&
      body.name.length <= 30
    );
  }
  if (path.startsWith("pictures/"))
    return path === "pictures/" + who.team && body.kind === "picture" && body.team === who.team;
  if (path.startsWith("scores/")) {
    if (locked || body.locked !== undefined) return false;
    // Leaders can turn reporting by teams off.
    if (t.docs["t/state"]?.settings?.teamsReport === false) return false;
    const [, , home, away] = path.slice(7).split("~");
    return (who.team === home || who.team === away) && body.home === home && body.away === away;
  }
  return false;
}

function broadcast(t, path, body) {
  for (const client of t.clients) {
    const data = visible(client.who, path, body);
    if (data !== undefined) client.res.write(`data: ${JSON.stringify({ path, data })}\n\n`);
  }
}

// The page: shared.html with the adapter for this server in front of the
// tournament scripts. Static files are read once at start.
const files = {
  "/tournament.js": ["tournament.js", "text/javascript; charset=utf-8"],
  "/shared.js": ["shared.js", "text/javascript; charset=utf-8"],
  "/online.js": ["server/online.js", "text/javascript; charset=utf-8"],
  "/start.js": ["server/start.js", "text/javascript; charset=utf-8"],
  "/look/laganda.css": ["look/laganda.css", "text/css; charset=utf-8"],
  "/look/icon.svg": ["look/icon.svg", "image/svg+xml"],
  "/look/figtree.woff2": ["look/figtree.woff2", "font/woff2"],
  "/qrcode.js": ["vendor/qrcode.js", "text/javascript; charset=utf-8"],
};
const assets = Object.fromEntries(
  Object.entries(files).map(([url, [file, type]]) => [
    url,
    { body: readFileSync(join(APP_DIR, file)), type },
  ]),
);
const pageHtml = readFileSync(join(APP_DIR, "shared.html"), "utf8")
  .replaceAll('="look/', '="/look/')
  .replaceAll('src="tournament.js"', 'src="/tournament.js"')
  .replace(
    '<script src="/tournament.js"></script>',
    '<script src="/qrcode.js"></script><script src="/online.js"></script><script src="/tournament.js"></script>',
  )
  .replace('src="shared.js"', 'src="/shared.js"');
const appsHtml = readFileSync(join(APP_DIR, "server/apps.html"), "utf8"); // the front page
const startHtml = readFileSync(join(APP_DIR, "server/start.html"), "utf8");

async function handle(req, res) {
  const url = new URL(req.url, "http://x");
  const path = url.pathname;
  const ip = clientIp(req);

  if (req.method === "GET" && path === "/")
    return send(res, 200, appsHtml, "text/html; charset=utf-8");
  if (req.method === "GET" && path === "/turnering")
    return send(res, 200, startHtml, "text/html; charset=utf-8");
  if (req.method === "GET" && path === "/healthz") return send(res, 200, { ok: true });
  if (req.method === "GET" && assets[path])
    return send(res, 200, assets[path].body, assets[path].type);
  if (req.method === "GET" && /^\/t\/[A-Za-z0-9_-]+$/.test(path)) {
    if (!tournaments.has(path.slice(3)))
      return send(res, 404, startHtml, "text/html; charset=utf-8");
    return send(res, 200, pageHtml, "text/html; charset=utf-8");
  }

  if (req.method === "POST" && path === "/api/tournaments") {
    if (!allow("create", ip, CREATE_PER_HOUR, 3600_000))
      return problem(res, 429, "Too many new tournaments");
    if (tournaments.size >= MAX_TOURNAMENTS) return problem(res, 507, "Full");
    const id = token(15);
    const key = token(24);
    tournaments.set(id, {
      keyHash: hash(key),
      docs: {},
      touched: Date.now(),
      clients: new Set(),
      dirty: true,
    });
    persist(id);
    log("created", { id });
    return send(res, 201, { id, key });
  }

  const m = /^\/api\/tournaments\/([^/]+)(?:\/(events|access|team-links|docs\/(.+)))?$/.exec(path);
  if (!m || !ID.test(m[1])) return problem(res, 404, "Not found");
  const t = tournaments.get(m[1]);
  if (!t) return problem(res, 404, "Not found");

  if (req.method === "GET" && m[2] === "events") {
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      "x-accel-buffering": "no",
      ...SECURITY_HEADERS,
    });
    const who = roleOf(t, req);
    const docs = {};
    for (const [p, body] of Object.entries(t.docs)) {
      const v = visible(who, p, body);
      if (v !== undefined) docs[p] = v;
    }
    res.write(`event: init\ndata: ${JSON.stringify({ docs })}\n\n`);
    const client = { res, who };
    t.clients.add(client);
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
    req.on("close", () => {
      clearInterval(ping);
      t.clients.delete(client);
    });
    return;
  }

  if (req.method === "GET" && m[2] === "access") return send(res, 200, roleOf(t, req));

  if (req.method === "GET" && m[2] === "team-links") {
    if (roleOf(t, req).role !== "leader") return problem(res, 403, "Leaders only");
    const teams = (url.searchParams.get("teams") ?? "")
      .split(",")
      .filter((x) => TEAM.test(x))
      .slice(0, 200);
    return send(res, 200, Object.fromEntries(teams.map((x) => [x, x + "." + teamKey(t, x)])));
  }

  if (req.method === "PUT" && m[3]) {
    const docPath = m[3];
    if (!DOC_PATH.test(docPath)) return problem(res, 400, "Bad document path");
    const who = roleOf(t, req);
    if (who.role === "viewer") return problem(res, 403, "This link can only watch");
    if (!allow("write", ip, WRITES_PER_MINUTE, 60_000)) return problem(res, 429, "Too many writes");
    const body = await readBody(req);
    if (!validBody(docPath, body)) return problem(res, 400, "Bad document");
    if (!mayWrite(t, who, docPath, body)) return problem(res, 403, "Not allowed for this link");
    if (!(docPath in t.docs) && Object.keys(t.docs).length >= MAX_DOCS)
      return problem(res, 507, "Full");
    t.docs[docPath] = body;
    t.touched = Date.now();
    t.dirty = true;
    broadcast(t, docPath, body);
    return send(res, 204, "");
  }

  return problem(res, 405, "Method not allowed");
}

const server = createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (!res.headersSent) problem(res, e.status ?? 500, e.status ? e.message : "Server error");
    if (!e.status) log("error", { error: String(e?.stack ?? e) });
  });
});
server.requestTimeout = 30_000;
server.listen(PORT, () => log("listening", { port: server.address().port }));

function shutdown() {
  clearInterval(flushTimer);
  clearInterval(pruneTimer);
  clearInterval(bucketTimer);
  for (const id of tournaments.keys()) persist(id);
  for (const t of tournaments.values()) for (const c of t.clients) c.res.end();
  server.close(() => process.exit(0));
  server.closeAllConnections();
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
