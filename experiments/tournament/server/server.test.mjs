// SPDX-License-Identifier: AGPL-3.0-only
// The standalone server's API: create, report with the key, watch without it,
// live events, and data kept across a restart.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const dataDir = mkdtempSync(join(tmpdir(), "tournament-"));
const script = fileURLToPath(new URL("server.mjs", import.meta.url));
let proc;

async function start() {
  proc = spawn(process.execPath, [script], {
    env: { ...process.env, PORT: "0", DATA_DIR: dataDir },
  });
  return new Promise((resolve, reject) => {
    proc.stdout.on("data", (chunk) => {
      for (const line of String(chunk).split("\n")) {
        if (line.includes('"listening"')) resolve(`http://127.0.0.1:${JSON.parse(line).port}`);
      }
    });
    proc.on("exit", (code) => reject(new Error("server exited " + code)));
  });
}
async function stop() {
  proc.removeAllListeners("exit");
  const done = new Promise((r) => proc.once("exit", r));
  proc.kill("SIGTERM");
  await done;
}
after(async () => {
  if (proc.exitCode === null) await stop();
  rmSync(dataDir, { recursive: true, force: true });
});

test("a tournament: leaders, teams and watchers", async () => {
  let base = await start();
  const front = await fetch(base + "/");
  assert.equal(front.status, 200);
  assert.match(await front.text(), /href="\/turnering"/);
  assert.equal(
    (await fetch(base + "/look/figtree.woff2")).headers.get("content-type"),
    "font/woff2",
  );
  const page = await fetch(base + "/turnering");
  assert.equal(page.status, 200);
  assert.match(await page.text(), /id="create"/);
  // Laganda's look from this server: no page tells another company who visits.
  for (const file of ["shared.html", "server/apps.html", "server/start.html"]) {
    const html = readFileSync(new URL("../" + file, import.meta.url), "utf8");
    assert.match(html, /look\/laganda\.css/);
    assert.doesNotMatch(html.replaceAll(/<a [^>]*>/g, ""), /https?:/); // a link is followed by choice
  }
  // The top of every page says which app it is, with links to the list and to its start.
  for (const [file, name] of [
    ["shared.html", "Turnering"],
    ["server/start.html", "Turnering"],
    ["../feedback/start.html", "Feedback"],
    ["../feedback/session.html", "Feedback"],
  ]) {
    const html = readFileSync(new URL("../" + file, import.meta.url), "utf8");
    assert.match(html, new RegExp(`<title>Laganda ${name}</title>`), file);
    assert.match(html, /<a href="\/" class="mark"/, file);
    assert.match(html, new RegExp(`<a href="/${name.toLowerCase()}">Laganda ${name}</a>`), file);
  }
  assert.match(page.headers.get("content-security-policy"), /default-src 'self'/);
  assert.equal((await fetch(base + "/qrcode.js")).status, 200);

  const created = await fetch(base + "/api/tournaments", { method: "POST" });
  assert.equal(created.status, 201);
  const { id, key } = await created.json();
  assert.equal((await fetch(base + "/t/" + id)).status, 200);
  assert.equal((await fetch(base + "/t/unknown123456789")).status, 404);
  const api = `${base}/api/tournaments/${id}`;
  const leader = { authorization: "Leader " + key };

  // Team links: leaders only; each team's key works for that team only.
  assert.equal((await fetch(api + "/team-links?teams=t1,t2")).status, 403);
  const links = await (await fetch(api + "/team-links?teams=t1,t2", { headers: leader })).json();
  const t1 = { authorization: "Team " + links.t1 };
  const t2 = { authorization: "Team " + links.t2 };
  const access = async (headers) => (await fetch(api + "/access", { headers })).json();
  assert.deepEqual(await access(leader), { role: "leader" });
  assert.deepEqual(await access(t1), { role: "team", team: "t1" });
  assert.deepEqual(await access({ authorization: "Team t1." + links.t2.split(".")[1] }), {
    role: "viewer",
  });
  assert.deepEqual(await access({}), { role: "viewer" });

  // A team's live stream: never the ranking list.
  const ctrl = new AbortController();
  const events = await fetch(api + "/events", { headers: t1, signal: ctrl.signal });
  const reader = events.body.getReader();
  const next = async () => new TextDecoder().decode((await reader.read()).value);
  assert.match(await next(), /event: init\ndata: \{"docs":\{\}\}/);

  const put = (path, body, headers) =>
    fetch(`${api}/docs/${path}`, {
      method: "PUT",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  assert.equal(
    (await put("t/state", { stage: "teams" }, { authorization: "Leader wrong-key-wrong-key" }))
      .status,
    403,
  );
  assert.equal((await put("other/doc", {}, leader)).status, 400);
  const priv = {
    playersText: "Anna\nBertil\nCilla",
    teams: [
      {
        id: "t1",
        strength: 5,
        players: [
          { name: "Cilla", rank: 3 },
          { name: "Anna", rank: 1 },
        ],
      },
      { id: "t2", strength: 2, players: [{ name: "Bertil", rank: 2 }] },
    ],
  };
  assert.equal((await put("t/private", priv, leader)).status, 204);
  // A team hears only its own members, alphabetically, without ranks.
  assert.deepEqual(JSON.parse((await next()).replace(/^data: /, "")), {
    path: "t/private",
    data: { team: { id: "t1", members: ["Anna", "Cilla"] } },
  });
  const state = {
    stage: "teams",
    playersText: "Anna",
    teams: [{ id: "t1", name: "Lag 1", rank: 1, players: ["Anna"] }],
  };
  assert.equal((await put("t/state", state, leader)).status, 204);
  // The team hears the public state, without players.
  assert.deepEqual(JSON.parse((await next()).replace(/^data: /, "")), {
    path: "t/state",
    data: { stage: "teams", teams: [{ id: "t1", name: "Lag 1", rank: 1 }] },
  });

  // Teams: their own name and their own matches, nothing else.
  assert.equal((await put("t/state", { stage: "x" }, t1)).status, 403);
  assert.equal(
    (await put("names/t1", { kind: "name", team: "t1", name: "Blixtarna" }, t1)).status,
    204,
  );
  assert.equal(
    (await put("names/t2", { kind: "name", team: "t2", name: "Snigeln" }, t1)).status,
    403,
  );
  const score = (home, away) => ({ tid: "abc", mid: "m1", home, away, sets: [[21, 15]] });
  assert.equal((await put("scores/abc~m1~t1~t3", score("t1", "t3"), t1)).status, 204);
  assert.equal((await put("scores/abc~m2~t2~t3", score("t2", "t3"), t1)).status, 403);
  assert.equal((await put("scores/abc~m1~t1~t3", score("t2", "t3"), t1)).status, 403);
  assert.equal((await put("scores/abc~m2~t2~t3", score("t2", "t3"), t2)).status, 204);
  assert.equal((await put("scores/abc~m1~t1~t3", score("t1", "t3"), {})).status, 403);

  // A leader locks a result: nobody changes it until a leader unlocks it.
  const locked = { ...score("t1", "t3"), locked: true };
  assert.equal((await put("scores/abc~m1~t1~t3", locked, t1)).status, 403);
  assert.equal((await put("scores/abc~m1~t1~t3", locked, leader)).status, 204);
  assert.equal((await put("scores/abc~m1~t1~t3", score("t1", "t3"), t1)).status, 403);
  assert.equal((await put("scores/abc~m1~t1~t3", { ...locked, locked: false }, t1)).status, 403);
  assert.equal((await put("scores/abc~m1~t1~t3", score("t1", "t3"), leader)).status, 403);
  assert.equal(
    (await put("scores/abc~m1~t1~t3", { ...locked, locked: false }, leader)).status,
    204,
  );
  assert.equal((await put("scores/abc~m1~t1~t3", score("t1", "t3"), t1)).status, 204);

  // A team's picture of itself: its own only, and a leader can remove it.
  const picture = (team, dataUrl) => ({ kind: "picture", team, dataUrl });
  const photo = "data:image/jpeg;base64,/9j/4AAQ";
  assert.equal((await put("pictures/t1", picture("t1", photo), t1)).status, 204);
  assert.equal((await put("pictures/t2", picture("t2", photo), t1)).status, 403);
  assert.equal((await put("pictures/t1", picture("t2", photo), t1)).status, 403);
  assert.equal(
    (await put("pictures/t1", picture("t1", "https://x.example/a.png"), t1)).status,
    400,
  );
  assert.equal((await put("pictures/t1", picture("t1", photo), {})).status, 403);
  assert.equal((await put("pictures/t2", picture("t2", photo), t2)).status, 204);
  assert.equal((await put("pictures/t2", picture("t2", null), leader)).status, 204);

  // Leaders can let only themselves report.
  const leadersOnly = { ...state, settings: { teamsReport: false } };
  assert.equal((await put("t/state", leadersOnly, leader)).status, 204);
  assert.equal((await put("scores/abc~m1~t1~t3", score("t1", "t3"), t1)).status, 403);
  assert.equal((await put("scores/abc~m1~t1~t3", score("t1", "t3"), leader)).status, 204);
  assert.equal(
    (await put("names/t1", { kind: "name", team: "t1", name: "Blixtarna" }, t1)).status,
    204,
  );
  assert.equal((await put("t/state", state, leader)).status, 204);

  // The logo: a small image as a data URL, written by leaders only.
  const png = "data:image/png;base64,iVBORw0KGgo=";
  assert.equal((await put("t/logo", { dataUrl: png }, t1)).status, 403);
  assert.equal((await put("t/logo", { dataUrl: "javascript:alert(1)" }, leader)).status, 400);
  assert.equal(
    (await put("t/logo", { dataUrl: "data:image/svg+xml;base64,PHN2Zz4=" }, leader)).status,
    400,
  );
  assert.equal(
    (await put("t/logo", { dataUrl: "data:image/png;base64," + "A".repeat(200_000) }, leader))
      .status,
    400,
  );
  assert.equal((await put("t/logo", { dataUrl: png }, leader)).status, 204);
  ctrl.abort();

  await stop();
  base = await start();
  const read = async (headers) => {
    const res = await fetch(`${base}/api/tournaments/${id}/events`, {
      headers,
      signal: AbortSignal.timeout(2000),
    });
    const text = new TextDecoder().decode((await res.body.getReader().read()).value);
    await res.body.cancel().catch(() => {});
    return JSON.parse(text.split("data: ")[1]).docs;
  };
  const forLeader = await read(leader);
  assert.equal(forLeader["t/private"].playersText, "Anna\nBertil\nCilla");
  assert.equal(forLeader["t/state"].playersText, "Anna");
  assert.equal(forLeader["names/t1"].name, "Blixtarna");
  const forViewer = await read({});
  assert.equal(forViewer["t/private"], undefined);
  assert.equal(forViewer["t/state"].playersText, undefined);
  assert.ok(forViewer["scores/abc~m1~t1~t3"]);
  assert.equal(forViewer["t/logo"].dataUrl, "data:image/png;base64,iVBORw0KGgo=");
  // Pictures reach leaders and teams, not those who only watch.
  assert.equal(forViewer["pictures/t1"], undefined);
  assert.equal(forLeader["pictures/t1"].dataUrl, photo);
  const forTeam2 = await read(t2);
  assert.equal(forTeam2["pictures/t1"].dataUrl, photo);
  delete forTeam2["pictures/t1"];
  assert.deepEqual(forTeam2["t/private"], { team: { id: "t2", members: ["Bertil"] } });
});
