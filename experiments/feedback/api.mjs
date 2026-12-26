// SPDX-License-Identifier: AGPL-3.0-only
// The feedback app's part of the server (experiments/tournament/server): a
// session with players and one chat per player, between that player and the
// session's leaders. No accounts: the leaders' link sees everything, a
// player's link only that player, and without a key there is nothing to see.
// Everything is deleted exactly LIFE_DAYS after the session was made.
//
// On the disk a session is a directory, `<created>-<id>`, with session.json
// and one file per picture. The time is in the name so that a session is
// removed in time also if its file can not be read.
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  allow,
  derivedKey,
  derivedKeyOk,
  hash,
  keyOk,
  log,
  openStream,
  parseObject,
  problem,
  readBytes,
  SECURITY_HEADERS,
  send,
  token,
} from "../tournament/server/http.mjs";
import { cleanJpeg } from "./jpeg.mjs";

export const LIFE_DAYS = 10;
const LIFE_MS = LIFE_DAYS * 86400_000;

const env = process.env;
export const LIMITS = {
  sessions: Number(env.FEEDBACK_MAX_SESSIONS ?? 1000),
  /** All sessions together, on the disk. */
  totalBytes: Number(env.FEEDBACK_MAX_MB ?? 5000) * 1e6,
  /** All sessions' texts together: these are also kept in memory. */
  textBytes: 200e6,
  sessionBytes: 150e6,
  players: 100,
  messages: 3000,
  pictures: 400,
  pictureBytes: 1.5e6,
  pictureSide: 1280,
  nameLength: 60,
  textLength: 1000,
  streams: 400,
  // Per address. A whole team may sit behind one, in a sports hall's network.
  createPerHour: Number(env.CREATE_PER_HOUR ?? 30),
  writesPerMinute: Number(env.WRITES_PER_MINUTE ?? 600),
  readsPerMinute: 3000,
};

const here = fileURLToPath(new URL(".", import.meta.url));
const ID = /^[A-Za-z0-9_-]{16,32}$/;
const DIR = /^(\d{12,15})-([A-Za-z0-9_-]{16,32})$/;
const PLAYER = /^p[A-Za-z0-9_-]{8}$/;
const MESSAGE = /^[0-9a-f]{32}$/;

// --- what people write -----------------------------------------------------------

// Characters that draw nothing or turn the text around them, except line
// breaks and what joins letters and emoji.
// eslint-disable-next-line no-control-regex
const INVISIBLE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufeff]/g;

/** One line, 1 to `max` characters, or null. */
function line(v, max = LIMITS.nameLength) {
  if (typeof v !== "string") return null;
  const s = v.replace(INVISIBLE, " ").replace(/\s+/g, " ").trim();
  return s && s.length <= max ? s : null;
}
/** A message's text ("" is allowed: a picture may stand alone), or null. */
function text(v) {
  if (typeof v !== "string") return null;
  const s = v
    .replace(/\r\n?/g, "\n")
    .replace(INVISIBLE, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return s.length <= LIMITS.textLength ? s : null;
}
function date(v) {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(v + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : null;
}

/**
 * The app: `owns(path)` says which addresses are its own and `handle` answers
 * them. `now` and `limits` are for the tests.
 */
export function createFeedback({ dataDir, now = Date.now, limits = {} }) {
  const max = { ...LIMITS, ...limits };
  /**
   * id -> { id, dir, keyHash, name, date, created, players, n, rev, jsonBytes,
   * clients, dirty }; players: id -> { id, name, messages, gone, rev }. `n`
   * numbers the messages, `rev` counts changes (see /events).
   */
  const sessions = new Map();
  // Together with a rev: counts from before a restart are never taken for new ones.
  const boot = token(6);

  // --- storage ----------------------------------------------------------------

  const pictureFile = (s, player, message) => join(s.dir, `${player}.${message}.jpg`);
  const messagesOf = (s) => [...s.players.values()].flatMap((p) => p.messages);
  const pictureBytes = (s) => messagesOf(s).reduce((sum, m) => sum + (m.picture?.bytes ?? 0), 0);
  const remove = (path) => rmSync(path, { recursive: true, force: true });

  function load(dir, created, id) {
    const v = JSON.parse(readFileSync(join(dir, "session.json"), "utf8"));
    const s = {
      id,
      dir,
      created,
      keyHash: Buffer.from(v.keyHash, "base64"),
      name: v.name,
      date: v.date,
      players: new Map(v.players.map((p) => [p.id, { ...p, rev: 0 }])),
      n: v.n,
      rev: 0,
      jsonBytes: statSync(join(dir, "session.json")).size,
      clients: new Set(),
      dirty: false,
    };
    // Pictures whose message was never written, or is deleted (the server stopped in between).
    const known = new Set(["session.json"]);
    for (const p of s.players.values())
      for (const m of p.messages) if (m.picture) known.add(`${p.id}.${m.id}.jpg`);
    for (const file of readdirSync(dir)) if (!known.has(file)) remove(join(dir, file));
    sessions.set(id, s);
  }

  /** Removes what is too old from the disk, whether it could be read or not. */
  function sweepDisk() {
    for (const name of readdirSync(dataDir)) {
      const m = DIR.exec(name);
      if (m && Number(m[1]) + LIFE_MS <= now() && !sessions.has(m[2])) {
        remove(join(dataDir, name));
        log("feedback: deleted after its time", { id: m[2] });
      }
    }
  }

  mkdirSync(dataDir, { recursive: true });
  sweepDisk();
  for (const name of readdirSync(dataDir)) {
    const m = DIR.exec(name);
    if (!m) continue;
    try {
      load(join(dataDir, name), Number(m[1]), m[2]);
    } catch (e) {
      // The kind of error only: its text can quote the file, which has names in it.
      log("feedback: skipped unreadable session", { id: m[2], error: e?.code ?? e?.name });
    }
  }
  log("feedback: loaded", { sessions: sessions.size });

  function persist(s) {
    if (!s.dirty) return;
    const body = JSON.stringify({
      keyHash: s.keyHash.toString("base64"),
      name: s.name,
      date: s.date,
      n: s.n,
      players: [...s.players.values()].map(({ id, name, messages, gone }) => ({
        id,
        name,
        messages,
        gone,
      })),
    });
    const file = join(s.dir, "session.json");
    writeFileSync(file + ".tmp", body);
    renameSync(file + ".tmp", file);
    s.jsonBytes = Buffer.byteLength(body);
    s.dirty = false;
  }

  function dropSession(s, why) {
    sessions.delete(s.id);
    for (const c of s.clients) {
      c.res.write(`data: ${JSON.stringify({ type: "gone" })}\n\n`);
      c.res.end();
    }
    remove(s.dir);
    log("feedback: " + why, { id: s.id });
  }

  const expired = (s) => s.created + LIFE_MS <= now();
  /** A session that still lives. Its time is checked here too, not only by the timer. */
  function find(id) {
    const s = sessions.get(id);
    if (s && expired(s)) {
      dropSession(s, "deleted after its time");
      return undefined;
    }
    return s;
  }

  function flush() {
    for (const s of sessions.values()) {
      try {
        if (find(s.id)) persist(s);
      } catch (e) {
        // A full disk, say: kept in memory and tried again.
        log("feedback: could not write", { id: s.id, error: e?.code ?? e?.name });
      }
    }
  }
  const flushTimer = setInterval(flush, 1000);
  const sweepTimer = setInterval(sweepDisk, 3600_000);

  // --- who is asking --------------------------------------------------------------

  // The key comes in the Authorization header ("Leader <key>", "Player
  // <id>.<key>"): Caddy leaves that header out of its access log.
  function roleOf(s, req) {
    const [kind, value = ""] = String(req.headers.authorization ?? "").split(" ");
    if (kind === "Leader" && keyOk(s.keyHash, value)) return { role: "leader" };
    if (kind === "Player") {
      const [player, key] = value.split(".");
      if (s.players.has(player) && derivedKeyOk(s.keyHash, "player:" + player, key))
        return { role: "player", player };
    }
    return null;
  }

  /** A player as `who` may see it: only leaders get the key for the player's link. */
  const playerView = (s, who, p) => ({
    id: p.id,
    name: p.name,
    ...(who.role === "leader" ? { key: p.id + "." + derivedKey(s.keyHash, "player:" + p.id) } : {}),
  });
  const sessionView = (s) => ({
    name: s.name,
    date: s.date,
    created: s.created,
    expires: s.created + LIFE_MS,
  });
  const revOf = (s, who) =>
    boot + "." + (who.role === "leader" ? s.rev : (s.players.get(who.player)?.rev ?? 0));

  /**
   * Tells every open page that may know: about one player the leaders and
   * that player, otherwise (player null) all. `make` gives what each may see.
   */
  function changed(s, player, make) {
    s.dirty = true;
    s.rev++;
    for (const p of s.players.values()) if (player === null || p.id === player) p.rev++;
    for (const c of s.clients) {
      if (player !== null && c.who.role !== "leader" && c.who.player !== player) continue;
      c.res.write(`data: ${JSON.stringify({ ...make(c.who), rev: revOf(s, c.who) })}\n\n`);
      // A phone that has stopped receiving: it gets everything when it is back.
      if (c.res.writableLength > 1e6) c.res.destroy();
    }
  }

  // --- requests ---------------------------------------------------------------------

  function addPlayers(s, names) {
    const added = names.map((name) => ({
      id: "p" + token(6),
      name,
      messages: [],
      gone: [],
      rev: 0,
    }));
    for (const p of added) s.players.set(p.id, p);
    return added;
  }
  /** Names from a request: none empty or too long, and room for them. */
  function namesFrom(list, already) {
    if (!Array.isArray(list) || already + list.length > max.players) return null;
    const names = list.map((x) => line(x));
    return names.includes(null) ? null : names;
  }

  async function create(req, res, ip) {
    if (!allow("feedback-create", ip, max.createPerHour, 3600_000))
      return problem(res, 429, "Too many new sessions");
    const body = parseObject(await readBytes(req, 64 * 1024));
    const name = line(body.name);
    const day = date(body.date);
    const names = namesFrom(body.players, 0);
    if (!name || !day || !names) return problem(res, 400, "Bad session");
    if (sessions.size >= max.sessions || textBytes() >= max.textBytes)
      return problem(res, 507, "Full");
    const id = token(15);
    const key = token(24);
    const created = now();
    const s = {
      id,
      dir: join(dataDir, created + "-" + id),
      keyHash: hash(key),
      name,
      date: day,
      created,
      players: new Map(),
      n: 0,
      rev: 0,
      jsonBytes: 0,
      clients: new Set(),
      dirty: true,
    };
    addPlayers(s, names);
    mkdirSync(s.dir);
    persist(s);
    sessions.set(id, s);
    log("feedback: created", { id });
    return send(res, 201, { id, key, expires: created + LIFE_MS });
  }

  const textBytes = () => [...sessions.values()].reduce((sum, s) => sum + s.jsonBytes, 0);
  const allBytes = () =>
    [...sessions.values()].reduce((sum, s) => sum + s.jsonBytes + pictureBytes(s), 0);

  /**
   * A new message: one line of JSON ({ text, name }) and, from a leader, the
   * picture's bytes after it, so that both arrive or neither. The browser made
   * the ID, so a message sent again after a lost answer is not stored twice.
   */
  async function addMessage(req, res, s, who, playerId, id) {
    const known = () => {
      const p = s.players.get(playerId);
      const before = p?.messages.find((m) => m.id === id);
      if (before) return (send(res, 200, before), true);
      // Deleted while the sender was still trying: it stays deleted.
      if (!p || p.gone.includes(id)) return (problem(res, 410, "Deleted"), true);
      return false;
    };
    const body = await readBytes(req, max.pictureBytes + 16 * 1024);
    // Things may have happened while the body was on its way.
    if (!find(s.id)) return problem(res, 404, "Not found");
    if (known()) return;

    const cut = body.indexOf(0x0a);
    const head = parseObject(cut < 0 ? body : body.subarray(0, cut));
    const raw = cut < 0 ? null : body.subarray(cut + 1);
    const words = text(head.text ?? "");
    const leader = who.role === "leader";
    const name = leader ? line(head.name) : undefined;
    if (words === null || (leader && !name) || (!raw && !words))
      return problem(res, 400, "Bad message");
    if (raw && !leader) return problem(res, 403, "Only leaders send pictures");
    if (raw && raw.length > max.pictureBytes) return problem(res, 413, "Too large a picture");
    const picture = raw && cleanJpeg(raw, max.pictureSide);
    if (raw && !picture) return problem(res, 400, "Not a picture this app takes");

    const all = messagesOf(s);
    const size = picture ? picture.data.length : 0;
    if (all.length >= max.messages || textBytes() >= max.textBytes)
      return problem(res, 507, "Full");
    if (
      picture &&
      (all.filter((m) => m.picture).length >= max.pictures ||
        pictureBytes(s) + size > max.sessionBytes ||
        allBytes() + size > max.totalBytes)
    )
      return problem(res, 507, "Full of pictures");

    // The picture first: a message on the disk always has its picture.
    if (picture) writeFileSync(pictureFile(s, playerId, id), picture.data);
    const message = {
      id,
      n: ++s.n,
      at: now(),
      by: who.role,
      ...(leader ? { name } : {}),
      text: words,
      ...(picture ? { picture: { w: picture.width, h: picture.height, bytes: size } } : {}),
    };
    s.players.get(playerId).messages.push(message);
    changed(s, playerId, () => ({ type: "message", player: playerId, message }));
    return send(res, 201, message);
  }

  function deleteMessage(res, s, who, player, id) {
    const m = player.messages.find((x) => x.id === id);
    if (!m) return send(res, 204, "");
    if (who.role !== "leader" && m.by !== "player")
      return problem(res, 403, "Only your own messages");
    player.messages = player.messages.filter((x) => x !== m);
    player.gone = [...player.gone, id].slice(-500);
    if (m.picture) remove(pictureFile(s, player.id, id));
    changed(s, player.id, () => ({ type: "message-gone", player: player.id, id }));
    return send(res, 204, "");
  }

  function events(req, res, url, s, who) {
    if (s.clients.size >= max.streams) return problem(res, 503, "Too many open pages");
    const client = { res, who };
    openStream(req, res, () => s.clients.delete(client));
    s.clients.add(client);
    // Bad coverage means many new connections: one that has missed nothing gets no copy of it all.
    const rev = revOf(s, who);
    if (url.searchParams.get("rev") === rev)
      return void res.write(`data: ${JSON.stringify({ type: "same", rev })}\n\n`);
    const players = [...s.players.values()].filter(
      (p) => who.role === "leader" || p.id === who.player,
    );
    const init = {
      type: "init",
      rev,
      role: who.role,
      session: sessionView(s),
      players: players.map((p) => ({ ...playerView(s, who, p), messages: p.messages })),
    };
    res.write(`data: ${JSON.stringify(init)}\n\n`);
  }

  async function api(req, res, url, ip) {
    const path = url.pathname;
    const write = req.method !== "GET";
    if (!allow("feedback-read", ip, max.readsPerMinute, 60_000))
      return problem(res, 429, "Too many requests");
    if (write && !allow("feedback-write", ip, max.writesPerMinute, 60_000))
      return problem(res, 429, "Too many writes");
    if (path === "/api/feedback")
      return req.method === "POST" ? create(req, res, ip) : problem(res, 405, "Method not allowed");

    const [id, part, playerId, kind, messageId, ...rest] = path
      .slice("/api/feedback/".length)
      .split("/");
    const s = ID.test(id) ? find(id) : undefined;
    if (!s || rest.length) return problem(res, 404, "Not found");
    const who = roleOf(s, req);
    if (!who) return problem(res, 403, "This link does not open the session");
    const leader = who.role === "leader";
    const route = [
      req.method,
      part,
      playerId === undefined ? undefined : "id",
      kind,
      messageId === undefined ? undefined : "id",
    ]
      .filter((x) => x !== undefined)
      .join(" ");

    if (route === "GET events") return events(req, res, url, s, who);

    // Everything about one player: for the leaders and that player.
    if (playerId !== undefined) {
      if (!leader && who.player !== playerId) return problem(res, 403, "Another player");
      const player = PLAYER.test(playerId) ? s.players.get(playerId) : undefined;
      if (!player) return problem(res, 410, "No such player");
      if (messageId !== undefined && !MESSAGE.test(messageId))
        return problem(res, 400, "Bad message ID");
      if (route === "PUT players id messages id")
        return addMessage(req, res, s, who, playerId, messageId);
      if (route === "DELETE players id messages id")
        return deleteMessage(res, s, who, player, messageId);
      if (route === "GET players id pictures id") {
        const m = player.messages.find((x) => x.id === messageId);
        if (!m?.picture) return problem(res, 404, "No such picture");
        return send(res, 200, await readFile(pictureFile(s, playerId, messageId)), "image/jpeg");
      }
      if (!leader) return problem(res, 403, "Leaders only");
      if (route === "PATCH players id") {
        const name = line(parseObject(await readBytes(req, 4096)).name);
        if (!name) return problem(res, 400, "Bad name");
        player.name = name;
        changed(s, playerId, (to) => ({ type: "player", player: playerView(s, to, player) }));
        return send(res, 204, "");
      }
      if (route === "DELETE players id") {
        for (const m of player.messages) if (m.picture) remove(pictureFile(s, playerId, m.id));
        changed(s, playerId, () => ({ type: "player-gone", id: playerId }));
        s.players.delete(playerId);
        for (const c of s.clients) if (c.who.player === playerId) c.res.end();
        log("feedback: player deleted", { id, player: playerId });
        return send(res, 204, "");
      }
      return problem(res, 405, "Method not allowed");
    }

    if (!leader) return problem(res, 403, "Leaders only");
    if (route === "POST players") {
      const names = namesFrom(parseObject(await readBytes(req, 64 * 1024)).players, s.players.size);
      if (!names?.length) return problem(res, 400, "Bad list of players");
      const added = addPlayers(s, names);
      for (const p of added)
        changed(s, p.id, (to) => ({ type: "player", player: playerView(s, to, p) }));
      return send(res, 201, { players: added.map((p) => p.id) });
    }
    if (route === "PATCH") {
      const body = parseObject(await readBytes(req, 4096));
      const name = line(body.name);
      const day = date(body.date);
      if (!name || !day) return problem(res, 400, "Bad name or date");
      s.name = name;
      s.date = day;
      changed(s, null, () => ({ type: "session", session: sessionView(s) }));
      return send(res, 204, "");
    }
    if (route === "DELETE") {
      dropSession(s, "deleted by a leader");
      return send(res, 204, "");
    }
    return problem(res, 405, "Method not allowed");
  }

  // --- pages -------------------------------------------------------------------------

  const js = "text/javascript; charset=utf-8";
  const html = "text/html; charset=utf-8";
  const page = (file) => readFileSync(join(here, file));
  const assets = {
    "/feedback/style.css": { body: page("style.css"), type: "text/css; charset=utf-8" },
    "/feedback/store.js": { body: page("store.js"), type: js },
    "/feedback/start.js": { body: page("start.js"), type: js },
    "/feedback/online.js": { body: page("online.js"), type: js },
    "/feedback/report.js": { body: page("report.js"), type: js },
    "/feedback/session.js": { body: page("session.js"), type: js },
  };
  const startHtml = page("start.html");
  const sessionHtml = page("session.html");
  // Pictures are fetched with the key in a header and shown from the page's memory (blob:).
  const sessionHeaders = {
    "content-security-policy": SECURITY_HEADERS["content-security-policy"].replace(
      "img-src 'self' data:",
      "img-src 'self' data: blob:",
    ),
  };

  return {
    owns: (path) =>
      path === "/feedback" ||
      path.startsWith("/feedback/") ||
      path === "/api/feedback" ||
      path.startsWith("/api/feedback/"),
    async handle(req, res, url, ip) {
      const path = url.pathname;
      if (path.startsWith("/api/")) return api(req, res, url, ip);
      if (req.method !== "GET") return problem(res, 405, "Method not allowed");
      if (path === "/feedback") return send(res, 200, startHtml, html);
      if (Object.hasOwn(assets, path)) return send(res, 200, assets[path].body, assets[path].type);
      // The same page when there is no such session: it says so itself.
      const id = path.slice("/feedback/".length);
      if (ID.test(id)) return send(res, find(id) ? 200 : 404, sessionHtml, html, sessionHeaders);
      return problem(res, 404, "Not found");
    },
    /** What the timers do, at once (for the tests). */
    flush() {
      flush();
      sweepDisk();
    },
    close() {
      clearInterval(flushTimer);
      clearInterval(sweepTimer);
      flush();
      for (const s of sessions.values()) for (const c of s.clients) c.res.end();
    },
  };
}
