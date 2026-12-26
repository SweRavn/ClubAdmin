// SPDX-License-Identifier: AGPL-3.0-only
// The shared page (shared.html): the same tournament for everyone who opens
// it, with three roles. A leader sees and changes everything, including the
// ranking list; a team (its own link, usually a QR code from the leader)
// reports its own matches and names itself; a viewer only watches. The
// ranking list and the players of each team are in their own document
// (t/private) that only leaders receive in full; the server gives a team
// only its own members (alphabetically, no ranks). The rest is public:
//   t/state     teams (id, name, rank), settings, groups, matches, play-off
//   t/private   players text and the teams' players (leaders only)
//   t/clock     the shared clock
//   t/logo      the tournament's logo (a small image as a data URL)
//   names/<id>  a team's own name
//   pictures/<id>  a team's picture of itself (leaders and teams, not viewers)
//   scores/<tid>~<match>~<home>~<away>   one result per document; a leader
//                  can lock it (locked: true), and then nobody changes it
// Knockout rounds after the first are derived from results. On the
// server (server/) online.js gives the page its database and tells it its
// role. Without a database the page runs in this tab only.
{
  const T = globalThis.Tournament;
  const MODES = {
    groups: "Bara gruppspel",
    ab: "Gruppspel, sedan A- och B-slutspel (alla mot alla)",
    ko: "Gruppspel, sedan slutspel och final",
  };
  const DEFAULT_SETTINGS = {
    groups: 1,
    courts: 2,
    mode: "ab",
    koTeams: 4,
    bronze: true,
    sets: 1,
    setKind: "time",
    minutes: 10,
    timeBy: "set", // or "total": totalMinutes is chosen and minutes follows
    totalMinutes: 120,
    pause: 5, // minutes between the matches
    target: 21,
    teamsReport: true, // may teams report their own results (else leaders only)
  };
  const blankState = () => ({
    title: "",
    tid: "",
    teams: [],
    settings: { ...DEFAULT_SETTINGS },
    stage: "players",
    groups: [],
    matches: [],
    playoff: null,
    seq: 0,
  });
  const blankPrivate = () => ({ playersText: "", teamSize: 4, teamCount: "", seed: 0, teams: [] });

  let S = blankState(); // public setup
  let P = blankPrivate(); // leaders only
  let names = new Map(); // team id -> name the team or a leader gave
  let scores = new Map(); // "match~home~away" -> sets
  let locks = new Set(); // the keys of results a leader has locked
  let pictures = new Map(); // team id -> data URL
  let clockDoc = { running: false, endsAt: 0, left: null, tid: "" };
  let mode = "connecting"; // connecting | shared | local | offline
  let role = "leader"; // leader | team | viewer
  let myTeam = null; // the team id on a team page
  let access = null; // from online.js: { role, team, teamLink(id) }
  let canWrite = true;
  let message = "";
  let confirmRestart = false;
  let db = null;
  let logo = null; // data URL
  let myMembers = []; // a team page's own players
  let search = ""; // leaders: a child's name
  let moving = null; // leaders: { team, rank } of the player whose move menu is open
  // Leaders: is the ranking list open? Children may look at the leaders' screen,
  // so once teams exist nothing there tells that they were made by ranking.
  let showRanking = false;
  let overview = false; // leaders: only the teams and their QR codes, to show the children
  const drafts = new Map(); // "matchId-set" -> [home, away], half typed

  const app = document.getElementById("app");
  const status = document.getElementById("status");
  const isLeader = () => role === "leader";

  // --- storage --------------------------------------------------------------

  const queues = {};
  /** One write at a time per document; the latest value wins a burst. */
  function write(path, body) {
    if (mode === "local" || !db || !canWrite) return;
    const q = (queues[path] ??= { busy: false, next: null });
    q.next = body;
    if (q.busy) return;
    const run = async () => {
      q.busy = true;
      while (q.next) {
        const b = q.next;
        q.next = null;
        try {
          await db.doc(path).set(b);
        } catch (e) {
          if (e?.code === "invalid_argument") {
            message = "Det här kunde inte sparas: " + (e?.message ?? "inte tillåtet");
          } else if (e?.code === "unavailable") {
            q.next ??= b;
            await new Promise((r) => setTimeout(r, 500 + Math.random() * 1000));
            continue;
          } else {
            message = "Kunde inte spara: " + (e?.message ?? "okänt fel");
          }
          scheduleRender();
        }
      }
      q.busy = false;
    };
    run();
  }

  const clone = (v) => JSON.parse(JSON.stringify(v));

  function saveState() {
    S.matches = S.matches.map(({ sets: _sets, ...m }) => m);
    write("t/state", clone(S));
    scheduleRender();
  }

  function savePrivate() {
    write("t/private", clone(P));
    scheduleRender();
  }

  const scoreKey = (mid, home, away) => `${mid}~${home}~${away}`;

  /** `locked` only when a leader locks or unlocks the result. */
  function saveScore(m, sets, locked) {
    const key = scoreKey(m.id, m.home, m.away);
    if (locked) locks.add(key);
    else locks.delete(key);
    if (sets) scores.set(key, sets);
    else scores.delete(key);
    if (S.tid)
      write(`scores/${S.tid}~${key}`, {
        tid: S.tid,
        mid: m.id,
        home: m.home,
        away: m.away,
        sets: sets ?? null,
        ...(locked === undefined ? {} : { locked }),
      });
    scheduleRender();
  }

  function saveName(teamId, name) {
    if (name) names.set(teamId, name);
    else names.delete(teamId);
    write("names/" + teamId, { kind: "name", team: teamId, name });
    scheduleRender();
  }

  function savePicture(teamId, dataUrl) {
    if (dataUrl) pictures.set(teamId, dataUrl);
    else pictures.delete(teamId);
    write("pictures/" + teamId, { kind: "picture", team: teamId, dataUrl });
    scheduleRender();
  }

  /** New teams are other people: their pictures go. */
  function clearPictures() {
    for (const id of [...pictures.keys()]) savePicture(id, null);
  }

  function saveClock() {
    write("t/clock", { ...clockDoc });
    tick();
  }

  const isImage = (v) => typeof v === "string" && /^data:image\/(png|jpeg|webp);base64,/.test(v);

  let unsubScores = null;
  function watchScores(tid) {
    unsubScores?.();
    unsubScores = null;
    scores = new Map();
    locks = new Set();
    if (!db || !tid) return;
    unsubScores = db
      .collection("scores")
      .where("tid", "==", tid)
      .onSnapshot(
        (snap) => {
          const next = new Map();
          locks = new Set();
          for (const d of snap.docs) {
            const v = d.data();
            if (v?.locked) locks.add(scoreKey(v.mid, v.home, v.away));
            if (v?.sets) next.set(scoreKey(v.mid, v.home, v.away), v.sets);
          }
          scores = next;
          scheduleRender();
        },
        () => {
          message = "Resultaten kan inte hämtas just nu. Ladda om sidan senare.";
          scheduleRender();
        },
      );
  }

  async function connect() {
    // The server's page (online.js) gives the database and the role.
    db = window.tournamentDb ?? null;
    access = db ? ((await window.tournamentAccess) ?? null) : null;
    if (!db || !access) {
      db = null;
      mode = "local";
      render();
      return;
    }
    role = access.role;
    myTeam = access.team ?? null;
    canWrite = role !== "viewer";
    const timer = setTimeout(() => {
      if (mode === "connecting") {
        mode = "offline";
        render();
      }
    }, 10000);
    db.doc("t/state").onSnapshot(
      (snap) => {
        if (!snap.metadata.fromCache) {
          clearTimeout(timer);
          mode = "shared";
        }
        const next = snap.exists ? clone(snap.data()) : blankState();
        next.settings = { ...DEFAULT_SETTINGS, ...(next.settings ?? {}) };
        next.teams ??= [];
        const tidChanged = next.tid !== S.tid;
        S = next;
        if (tidChanged) watchScores(S.tid);
        scheduleRender();
      },
      () => {
        clearTimeout(timer);
        mode = "offline";
        render();
      },
    );
    if (isLeader()) {
      db.doc("t/private").onSnapshot((snap) => {
        P = snap.exists ? { ...blankPrivate(), ...clone(snap.data()) } : blankPrivate();
        scheduleRender();
      });
    } else if (role === "team") {
      // The server sends a team only its own members.
      db.doc("t/private").onSnapshot((snap) => {
        const v = snap.exists ? snap.data() : null;
        myMembers = v?.team?.id === myTeam ? [...(v.team.members ?? [])] : [];
        scheduleRender();
      });
    }
    db.doc("t/logo").onSnapshot((snap) => {
      const v = snap.exists ? snap.data()?.dataUrl : null;
      logo = isImage(v) ? v : null;
      scheduleRender();
    });
    db.collection("names")
      .where("kind", "==", "name")
      .onSnapshot((snap) => {
        const next = new Map();
        for (const d of snap.docs) {
          const v = d.data();
          if (v?.name) next.set(v.team, v.name);
        }
        names = next;
        scheduleRender();
      });
    db.collection("pictures")
      .where("kind", "==", "picture")
      .onSnapshot((snap) => {
        const next = new Map();
        for (const d of snap.docs) {
          const v = d.data();
          if (isImage(v?.dataUrl)) next.set(v.team, v.dataUrl);
        }
        pictures = next;
        scheduleRender();
      });
    db.doc("t/clock").onSnapshot((snap) => {
      if (snap.exists) clockDoc = { ...snap.data() };
      tick();
    });
  }

  // --- derived data ------------------------------------------------------------

  /** For standings: ties end on the draw's order (rank 1 strongest), the same for everyone. */
  const teamsById = () =>
    new Map(S.teams.map((t) => [t.id, { id: t.id, strength: S.teams.length - t.rank + 1 }]));
  const teamName = (id) => names.get(id) || S.teams.find((t) => t.id === id)?.name || "?";
  const privateTeam = (id) => P.teams.find((t) => t.id === id);

  function withSets(m) {
    const sets = scores.get(scoreKey(m.id, m.home, m.away));
    const ok = sets?.length === S.settings.sets;
    return { ...m, sets: ok ? sets.map((s) => s.slice()) : T.emptySets(S.settings.sets) };
  }

  /** All matches with their results, the later knockout rounds derived. */
  function allMatches() {
    const list = S.matches.map(withSets);
    const po = S.playoff;
    if (po?.mode !== "ko") return { list, rounds: [], bronze: null };
    const byId = new Map(list.map((m) => [m.id, m]));
    const rounds = [po.first.map((id) => byId.get(id))];
    let bronze = null;
    const courts = S.settings.courts;
    for (;;) {
      const cur = rounds[rounds.length - 1];
      if (cur.length < 2) break;
      const winners = cur.map(T.winner);
      if (winners.some((w) => w === null)) break;
      const slot = Math.max(...cur.map((m) => m.slot)) + 1;
      const name = T.koRoundName(cur.length);
      const next = [];
      for (let i = 0; i + 1 < winners.length; i += 2) {
        const k = i / 2;
        next.push(
          withSets({
            id: `k${rounds.length + 1}_${k}`,
            phase: "ko",
            poolId: name,
            round: rounds.length + 1,
            slot: slot + Math.floor(k / courts),
            court: (k % courts) + 1,
            home: winners[i],
            away: winners[i + 1],
          }),
        );
      }
      if (cur.length === 2 && S.settings.bronze) {
        const final = next[0];
        bronze = withSets({
          id: "bronze",
          phase: "ko",
          poolId: "Bronsmatch",
          round: rounds.length + 1,
          slot: courts >= 2 ? final.slot : final.slot + 1,
          court: courts >= 2 ? 2 : 1,
          home: T.loser(cur[0]),
          away: T.loser(cur[1]),
        });
      }
      list.push(...next);
      rounds.push(next);
    }
    if (bronze) list.push(bronze);
    return { list, rounds, bronze };
  }

  // --- actions (leaders, except setScore and renames by a team) ----------------

  const newTid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  function createTeams(reshuffle) {
    const players = T.parsePlayers(P.playersText);
    if (players.length < 2) {
      message = "Skriv in minst två spelare, en per rad, bäst först.";
      render();
      return;
    }
    message = "";
    const count = Number(P.teamCount) || T.defaultTeamCount(players.length, P.teamSize);
    if (reshuffle) P.seed++;
    clearPictures();
    const teams = T.makeTeams(players, count, reshuffle ? P.seed : undefined);
    P.teams = teams.map((t) => ({ id: t.id, players: t.players, strength: t.strength }));
    S.teams = teams.map((t, i) => ({ id: t.id, name: t.name, rank: i + 1 }));
    S.settings.groups = S.teams.length <= 6 ? 1 : 2;
    if (S.teams.length < 4 && S.settings.mode === "ab") S.settings.mode = "groups";
    S.settings.koTeams = S.teams.length >= 4 ? 4 : 2;
    fitSets();
    S.stage = "teams";
    showRanking = false;
    savePrivate();
    saveState();
  }

  /** Move a player to another team (leaders, also once the tournament runs). */
  function movePlayer(from, rank, to) {
    const src = privateTeam(from);
    const dst = privateTeam(to);
    const player = src?.players.find((p) => p.rank === rank);
    moving = null;
    if (!player || !dst || src === dst || src.players.length <= 1) return render();
    src.players = src.players.filter((p) => p !== player);
    dst.players = [...dst.players, player].sort((a, b) => a.rank - b.rank);
    for (const t of [src, dst])
      t.strength =
        Math.round((t.players.reduce((s, p) => s + p.strength, 0) / t.players.length) * 10) / 10;
    savePrivate();
    render();
  }

  /** With a chosen total time, the length of a set follows from everything else. */
  function fitSets() {
    if (S.settings.timeBy === "total")
      S.settings.minutes = T.timePlan(S.teams.length, S.settings).minutes;
  }

  function nextId() {
    S.seq = (S.seq ?? 0) + 1;
    return "m" + S.seq;
  }

  function startGroups() {
    const { groups, courts, sets } = S.settings;
    S.tid = newTid();
    S.seq = 0;
    // Groups spread the strong teams: the draw's order, without the players.
    const ranked = S.teams.map((t) => ({ id: t.id, strength: S.teams.length - t.rank + 1 }));
    S.groups = T.makeGroups(ranked, groups);
    S.matches = T.schedule(
      S.groups.map((g) => ({ ...g, phase: "group" })),
      courts,
      1,
      nextId,
      sets,
    );
    S.playoff = null;
    S.stage = "groups";
    watchScores(S.tid);
    clockDoc = { running: false, endsAt: 0, left: S.settings.minutes * 60, tid: S.tid };
    saveClock();
    saveState();
  }

  const groupsDone = (list) => list.filter((m) => m.phase === "group").every(T.played);

  function startPlayoff() {
    const { list } = allMatches();
    if (!groupsDone(list)) return;
    const ranking = T.overallRanking(S.groups, list, teamsById());
    const { mode: m, courts, sets } = S.settings;
    const slot = Math.max(0, ...list.map((x) => x.slot)) + 1;
    if (m === "ab") {
      const { A, B } = T.splitAB(ranking);
      const pools = [
        { id: "A", phase: "A", teamIds: A },
        { id: "B", phase: "B", teamIds: B },
      ].filter((p) => p.teamIds.length >= 2);
      S.matches.push(...T.schedule(pools, courts, slot, nextId, sets));
      S.playoff = { mode: m, pools, ranking };
    } else {
      const pairs = T.bracketPairs(ranking.slice(0, S.settings.koTeams));
      const name = T.koRoundName(pairs.length * 2);
      const first = pairs.map(([home, away], i) => {
        const match = {
          id: nextId(),
          phase: "ko",
          poolId: name,
          round: 1,
          slot: slot + Math.floor(i / courts),
          court: (i % courts) + 1,
          home,
          away,
        };
        S.matches.push(match);
        return match.id;
      });
      S.playoff = { mode: m, first, ranking };
    }
    S.stage = "playoff";
    saveState();
  }

  const isLocked = (m) => locks.has(scoreKey(m.id, m.home, m.away));

  function setScore(m, index, home, away) {
    if (isLocked(m)) return render();
    const parse = (v) => (v.trim() === "" ? null : Number(v));
    const a = parse(home);
    const b = parse(away);
    const valid = (n) => n === null || (Number.isInteger(n) && n >= 0);
    if (!valid(a) || !valid(b)) return;
    // Half a result stays in this tab until both sides are written.
    const key = m.id + "-" + index;
    if ((a === null) !== (b === null)) {
      drafts.set(key, [a, b]);
      return;
    }
    drafts.delete(key);
    const sets = m.sets.map((s) => s.slice());
    sets[index] = a === null || b === null ? [null, null] : [a, b];
    const empty = sets.every(([x, y]) => x === null && y === null);
    saveScore(m, empty ? null : sets);
  }

  function renameTeam(id, name) {
    const clean = name.trim().slice(0, 30);
    if (!clean) return render();
    saveName(id, clean);
  }

  function restart() {
    for (const t of S.teams) if (names.has(t.id)) saveName(t.id, "");
    clearPictures();
    // A new draw keeps the tournament's title and who may report.
    const keep = { title: S.title, teamsReport: S.settings.teamsReport };
    S = blankState();
    S.title = keep.title ?? "";
    S.settings.teamsReport = keep.teamsReport !== false;
    P = { ...P, teams: [], seed: 0 };
    scores = new Map();
    locks = new Set();
    unsubScores?.();
    confirmRestart = false;
    savePrivate();
    saveState();
  }

  /** Members of a team are always shown alphabetically, never in ranking order. */
  const byName = (players) =>
    players.slice().sort((a, b) => a.name.localeCompare(b.name, "sv", { numeric: true }));
  const membersOf = (id) => byName(privateTeam(id)?.players ?? []).map((p) => p.name);

  function saveLogo(dataUrl) {
    logo = dataUrl;
    write("t/logo", { dataUrl });
    scheduleRender();
  }

  /** A picked image, made small (at most 256 px) and re-encoded, so any file becomes a plain PNG/WebP. */
  async function uploadLogo(file) {
    message = "";
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      let url = canvas.toDataURL("image/png");
      if (url.length > 150000) url = canvas.toDataURL("image/webp", 0.85);
      if (!url.startsWith("data:image/webp") && url.length > 150000)
        url = canvas.toDataURL("image/jpeg", 0.85);
      if (url.length > 190000) throw new Error("för stor");
      saveLogo(url);
    } catch {
      message = "Bilden gick inte att använda. Prova en PNG- eller JPG-bild.";
      scheduleRender();
    }
  }

  /**
   * A team's photo of itself, at most 800 px. Drawing it anew also removes
   * what the camera wrote in the file, such as the place it was taken.
   */
  async function uploadPicture(teamId, file) {
    message = "";
    try {
      const bitmap = await createImageBitmap(file);
      let url = "";
      for (const size of [800, 640, 480, 320]) {
        const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#fff"; // JPEG has no transparency
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        url = canvas.toDataURL("image/jpeg", 0.8);
        if (url.length <= 150000) break;
      }
      if (url.length > 190000) throw new Error("för stor");
      savePicture(teamId, url);
    } catch {
      message = "Bilden gick inte att använda. Prova en annan bild.";
      scheduleRender();
    }
  }

  const mayReport = (m) =>
    !isLocked(m) &&
    (isLeader() ||
      (role === "team" &&
        S.settings.teamsReport !== false &&
        (m.home === myTeam || m.away === myTeam)));

  // --- rendering -------------------------------------------------------------

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs ?? {})) {
      if (v === false || v === null || v === undefined) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "class") el.className = v;
      else if (k === "value") el.value = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false || c === "") continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  // A redraw while a pointer is down would swallow the click that caused it.
  let pointerDown = false;
  let pending = false;
  document.addEventListener("pointerdown", () => (pointerDown = true), true);
  document.addEventListener(
    "pointerup",
    () =>
      setTimeout(() => {
        pointerDown = false;
        if (pending) render();
      }, 0),
    true,
  );
  function scheduleRender() {
    if (pointerDown) pending = true;
    else queueMicrotask(render);
  }

  function safe(f) {
    try {
      return f();
    } catch {
      return null;
    }
  }

  function statusText() {
    if (mode === "connecting") return "Hämtar turneringen …";
    if (mode === "offline") return "Turneringen går inte att nå just nu.";
    if (mode === "local")
      return "Delning är inte tillgänglig här: turneringen finns bara i den här fliken.";
    if (role === "team")
      return S.settings.teamsReport === false
        ? "Lagsida: ni kan byta namn på laget och följa era matcher."
        : "Lagsida: ni kan rapportera era egna matcher och byta namn på laget.";
    if (role === "viewer") return "Du tittar på turneringen.";
    return "Ledarvy: du ser och kan ändra allt.";
  }

  function render() {
    pending = false;
    // Keep focus, typed text and caret across the redraw.
    const a = document.activeElement;
    const keep =
      a && a.id && app.contains(a)
        ? {
            id: a.id,
            value: a.value,
            s: safe(() => a.selectionStart),
            e: safe(() => a.selectionEnd),
          }
        : null;
    const y = window.scrollY;
    const { list, rounds, bronze } = allMatches();
    const started = S.stage === "groups" || S.stage === "playoff";
    const editable = canWrite && (mode === "shared" || mode === "local");
    status.textContent = statusText();
    updateHeader();
    document.body.classList.toggle("overview", overview && isLeader());
    const parts = [];
    if (message) parts.push(h("p", { class: "note" }, message));
    if (mode === "connecting") {
      parts.push(h("section", {}, h("p", { class: "muted" }, "Hämtar turneringen …")));
    } else if (isLeader() && overview) {
      parts.push(overviewSection());
    } else if (isLeader()) {
      parts.push(tournamentSection(editable));
      parts.push(playersSection(started || !editable));
      if (S.teams.length) parts.push(teamsSection(started || !editable, editable));
      if (S.teams.length && access?.teamLink) parts.push(teamLinksSection());
      if (started) {
        parts.push(matchesSection(list, editable, "3. Matcher"));
        parts.push(tablesSection(list, rounds, bronze));
      }
      parts.push(controls(list, editable));
    } else {
      if (role === "team") parts.push(myTeamSection(editable));
      if (!started) parts.push(waitingSection());
      else {
        if (role === "team") {
          const mine = list.filter((m) => m.home === myTeam || m.away === myTeam);
          parts.push(matchesSection(mine, editable, "Era matcher"));
        } else parts.push(matchesSection(list, false, "Matcher"));
        parts.push(tablesSection(list, rounds, bronze));
      }
    }
    app.replaceChildren(...parts);
    if (keep) {
      const el = document.getElementById(keep.id);
      if (el) {
        if (!el.disabled && "value" in el && el.tagName !== "SELECT" && el.type !== "file")
          el.value = keep.value;
        el.focus({ preventScroll: true });
        safe(() => el.setSelectionRange(keep.s, keep.e));
      }
    }
    window.scrollTo(0, y);
    tick();
  }

  const header = document.querySelector("header");
  const titleEl = document.querySelector("header h1");
  const introEl = document.querySelector("header p");
  let logoImg = null;
  function updateHeader() {
    const title = S.title || "Turnering";
    if (titleEl.textContent !== title) titleEl.textContent = title;
    document.title = title;
    if (introEl && !isLeader() && mode !== "connecting") {
      const intro = "Matcher, resultat och tabeller. Sidan uppdateras av sig själv.";
      if (introEl.textContent !== intro) introEl.textContent = intro;
    }
    if (logo) {
      if (!logoImg) {
        logoImg = document.createElement("img");
        logoImg.className = "logo";
        logoImg.alt = "";
        header?.append(logoImg);
      }
      if (logoImg.src !== logo) logoImg.src = logo;
    }
    if (logoImg) logoImg.hidden = !logo;
  }

  function tournamentSection(editable) {
    return h(
      "section",
      {},
      h("h2", {}, "Turnering"),
      h(
        "div",
        { class: "row" },
        h(
          "label",
          { class: "grow" },
          "Titel",
          h("input", {
            id: "title",
            value: S.title ?? "",
            maxlength: 60,
            placeholder: "Turnering",
            disabled: !editable,
            onchange: (e) => {
              S.title = e.target.value.trim().slice(0, 60);
              saveState();
            },
          }),
        ),
        access
          ? h(
              "label",
              {},
              logo ? "Byt logga" : "Logga (bild)",
              h("input", {
                id: "logo",
                type: "file",
                accept: "image/png,image/jpeg,image/webp,image/gif",
                disabled: !editable,
                onchange: (e) => {
                  const file = e.target.files?.[0];
                  if (file) uploadLogo(file);
                },
              }),
            )
          : null,
        access && logo
          ? h("button", { disabled: !editable, onclick: () => saveLogo(null) }, "Ta bort loggan")
          : null,
      ),
      h(
        "div",
        { class: "row" },
        h(
          "label",
          { class: "check" },
          h("input", {
            id: "teamsReport",
            type: "checkbox",
            checked: S.settings.teamsReport !== false,
            disabled: !editable,
            onchange: (e) => {
              S.settings.teamsReport = e.target.checked;
              saveState();
            },
          }),
          "Lagen får själva rapportera sina resultat (annars bara ledare)",
        ),
      ),
    );
  }

  function summary(text) {
    const p = T.parsePlayers(text);
    const c = Number(P.teamCount) || (p.length >= 2 ? T.defaultTeamCount(p.length, P.teamSize) : 0);
    const s = c ? T.teamSizes(p.length, c) : [];
    return c
      ? `${p.length} spelare → ${c} lag (${[...new Set(s)].sort().reverse().join(" eller ")} spelare per lag)`
      : `${p.length} spelare`;
  }

  function playersSection(locked) {
    const made = S.teams.length > 0;
    const toggle = made
      ? h(
          "button",
          {
            id: "ranking",
            "aria-expanded": showRanking ? "true" : "false",
            onclick: () => ((showRanking = !showRanking), render()),
          },
          showRanking ? "Dölj spelarlistan" : "Visa spelarlistan",
        )
      : null;
    if (made && !showRanking)
      return h(
        "section",
        {},
        h("h2", {}, "1. Spelare"),
        h("p", { class: "muted" }, `${T.parsePlayers(P.playersText).length} spelare.`),
        h("div", { class: "row" }, toggle),
      );
    const info = h("p", { class: "muted" }, summary(P.playersText));
    return h(
      "section",
      {},
      h("h2", {}, "1. Spelare enligt ranking"),
      h(
        "p",
        { class: "muted" },
        "En spelare per rad, bäst först. Lagen delas ut i ormordning (lag 1, 2, 3, 3, 2, 1, 1, 2, 3 …). Den bästa av N spelare väger N, den sämsta 1. Bara ledare ser listan och vilka som är i vilket lag.",
      ),
      h("textarea", {
        id: "players",
        value: P.playersText,
        disabled: locked,
        placeholder: "Anna\nBertil\nCecilia\n…",
        oninput: (e) => (info.textContent = summary(e.target.value)),
        onchange: (e) => {
          P.playersText = e.target.value;
          savePrivate();
        },
      }),
      h(
        "div",
        { class: "row" },
        h(
          "label",
          {},
          "Spelare per lag",
          h("input", {
            id: "teamSize",
            type: "number",
            min: 1,
            max: 12,
            value: P.teamSize,
            disabled: locked,
            onchange: (e) => {
              P.teamSize = Math.max(1, Number(e.target.value) || 4);
              savePrivate();
            },
          }),
        ),
        h(
          "label",
          {},
          "Antal lag (tomt = automatiskt)",
          h("input", {
            id: "teamCount",
            type: "number",
            min: 2,
            value: P.teamCount,
            disabled: locked,
            onchange: (e) => {
              P.teamCount = e.target.value;
              savePrivate();
            },
          }),
        ),
        h(
          "button",
          {
            class: "primary",
            disabled: locked,
            onclick: () => {
              const ta = document.getElementById("players");
              if (ta) P.playersText = ta.value;
              createTeams(false);
            },
          },
          S.teams.length ? "Skapa lagen igen" : "Skapa lag",
        ),
      ),
      info,
      toggle ? h("div", { class: "row" }, toggle) : null,
    );
  }

  function teamsSection(locked, editable) {
    const s = S.settings;
    const n = S.teams.length;
    const set = (k, v) => {
      s[k] = v;
      fitSets();
      saveState();
    };
    /** Starts from the total time it is now, so that nothing jumps. */
    const chooseTime = (by) => {
      if (by === "total") s.totalMinutes = Math.ceil(T.timePlan(n, s).total);
      set("timeBy", by);
    };
    const groupSizes = T.teamSizes(n, Math.min(Math.max(1, s.groups), Math.floor(n / 2) || 1));
    return h(
      "section",
      {},
      h("h2", {}, "2. Lag"),
      h(
        "p",
        { class: "muted" },
        "Byt namn genom att skriva i namnrutan. Tryck på en spelare för att flytta den till ett annat lag, även när turneringen har börjat.",
        showRanking ? " Styrka = medelvärdet av spelarnas vikt." : "",
      ),
      h(
        "div",
        { class: "teams" },
        S.teams.map((t) => {
          const pt = privateTeam(t.id);
          return h(
            "div",
            { class: "team" },
            h("input", {
              id: "name-" + t.id,
              value: teamName(t.id),
              "aria-label": "Lagnamn",
              disabled: !editable,
              onchange: (e) => renameTeam(t.id, e.target.value),
            }),
            pictures.has(t.id)
              ? [
                  picture(t.id, "teampic"),
                  h(
                    "button",
                    { disabled: !editable, onclick: () => savePicture(t.id, null) },
                    "Ta bort bilden",
                  ),
                ]
              : null,
            pt
              ? [
                  h(
                    "div",
                    { class: "tag" },
                    (showRanking ? `Styrka ${pt.strength} · ` : "") +
                      `${pt.players.length} spelare`,
                  ),
                  h(
                    "ul",
                    {},
                    byName(pt.players).map((p) => {
                      const open = moving?.team === t.id && moving.rank === p.rank;
                      if (!editable) return h("li", {}, p.name);
                      return h(
                        "li",
                        {},
                        h(
                          "button",
                          {
                            class: "pname" + (open ? " open" : ""),
                            "aria-expanded": open ? "true" : "false",
                            title: "Flytta till ett annat lag",
                            onclick: () => {
                              moving = open ? null : { team: t.id, rank: p.rank };
                              render();
                            },
                          },
                          p.name,
                        ),
                        open
                          ? h(
                              "div",
                              { class: "moveto" },
                              pt.players.length <= 1
                                ? h("span", { class: "muted" }, "Sista spelaren i laget.")
                                : [
                                    h("span", { class: "muted" }, "Flytta till"),
                                    ...S.teams
                                      .filter((o) => o.id !== t.id)
                                      .map((o) =>
                                        h(
                                          "button",
                                          { onclick: () => movePlayer(t.id, p.rank, o.id) },
                                          teamName(o.id),
                                        ),
                                      ),
                                  ],
                              h("button", { onclick: () => ((moving = null), render()) }, "Avbryt"),
                            )
                          : null,
                      );
                    }),
                  ),
                ]
              : null,
          );
        }),
      ),
      h(
        "div",
        { class: "row" },
        h(
          "button",
          { disabled: locked, onclick: () => createTeams(true) },
          "Blanda om (slumpad indelning, jämnad)",
        ),
      ),
      h("h3", {}, "Upplägg"),
      h(
        "div",
        { class: "row" },
        h(
          "label",
          {},
          "Grupper",
          h("input", {
            id: "groups",
            type: "number",
            min: 1,
            max: Math.max(1, Math.floor(n / 2)),
            value: s.groups,
            disabled: locked,
            onchange: (e) => set("groups", Math.max(1, Number(e.target.value) || 1)),
          }),
        ),
        h(
          "label",
          {},
          "Planer",
          h("input", {
            id: "courts",
            type: "number",
            min: 1,
            value: s.courts,
            disabled: locked,
            onchange: (e) => set("courts", Math.max(1, Number(e.target.value) || 1)),
          }),
        ),
        h(
          "label",
          {},
          "Efter gruppspelet",
          h(
            "select",
            { id: "mode", disabled: locked, onchange: (e) => set("mode", e.target.value) },
            Object.entries(MODES).map(([value, label]) =>
              h(
                "option",
                { value, selected: s.mode === value, disabled: value === "ab" && n < 4 },
                label,
              ),
            ),
          ),
        ),
        s.mode === "ko"
          ? h(
              "label",
              {},
              "Lag till slutspel",
              h(
                "select",
                {
                  id: "koTeams",
                  disabled: locked,
                  onchange: (e) => set("koTeams", Number(e.target.value)),
                },
                [2, 4, 8]
                  .filter((k) => k <= n)
                  .map((k) =>
                    h(
                      "option",
                      { value: k, selected: s.koTeams === k },
                      k === 2
                        ? "2 (bara final)"
                        : k === 4
                          ? "4 (semifinal, final)"
                          : "8 (kvartsfinal …)",
                    ),
                  ),
              ),
            )
          : null,
        h(
          "label",
          {},
          "Set per match",
          h(
            "select",
            { id: "sets", disabled: locked, onchange: (e) => set("sets", Number(e.target.value)) },
            [1, 2].map((k) => h("option", { value: k, selected: s.sets === k }, String(k))),
          ),
        ),
        h(
          "label",
          {},
          "Set spelas",
          h(
            "select",
            { id: "setKind", disabled: locked, onchange: (e) => set("setKind", e.target.value) },
            h("option", { value: "time", selected: s.setKind === "time" }, "på tid"),
            h("option", { value: "points", selected: s.setKind === "points" }, "till poäng"),
          ),
        ),
        s.setKind === "time"
          ? [
              h(
                "label",
                {},
                "Ange",
                h(
                  "select",
                  {
                    id: "timeBy",
                    disabled: locked,
                    onchange: (e) => chooseTime(e.target.value),
                  },
                  h("option", { value: "set", selected: s.timeBy !== "total" }, "tid per set"),
                  h("option", { value: "total", selected: s.timeBy === "total" }, "total tid"),
                ),
              ),
              s.timeBy === "total"
                ? h(
                    "label",
                    {},
                    "Total tid (minuter)",
                    h("input", {
                      id: "totalMinutes",
                      type: "number",
                      min: 1,
                      value: s.totalMinutes,
                      disabled: locked,
                      onchange: (e) =>
                        set("totalMinutes", Math.max(1, Number(e.target.value) || 120)),
                    }),
                  )
                : h(
                    "label",
                    {},
                    "Minuter per set",
                    h("input", {
                      id: "minutes",
                      type: "number",
                      min: 1,
                      step: 0.5,
                      value: s.minutes,
                      disabled: locked,
                      onchange: (e) => set("minutes", Math.max(1, Number(e.target.value) || 10)),
                    }),
                  ),
              h(
                "label",
                {},
                "Paus mellan matcher (minuter)",
                h("input", {
                  id: "pause",
                  type: "number",
                  min: 0,
                  step: 0.5,
                  value: s.pause,
                  disabled: locked,
                  onchange: (e) => set("pause", Math.max(0, Number(e.target.value) || 0)),
                }),
              ),
            ]
          : h(
              "label",
              {},
              "Poäng per set",
              h("input", {
                id: "target",
                type: "number",
                min: 1,
                value: s.target,
                disabled: locked,
                onchange: (e) => set("target", Math.max(1, Number(e.target.value) || 21)),
              }),
            ),
        s.mode === "ko" && s.koTeams >= 4
          ? h(
              "label",
              { class: "check" },
              h("input", {
                id: "bronze",
                type: "checkbox",
                checked: s.bronze,
                disabled: locked,
                onchange: (e) => set("bronze", e.target.checked),
              }),
              "Bronsmatch",
            )
          : null,
      ),
      h(
        "p",
        { class: "muted" },
        `Gruppstorlek: ${groupSizes.join(", ")} lag.`,
        new Set(groupSizes).size > 1
          ? " Grupper av olika storlek ger olika många matcher per lag."
          : "",
        s.mode === "ab"
          ? ` A-slutspel: de ${Math.ceil(n / 2)} bästa efter gruppspelet, B-slutspel: övriga ${Math.floor(n / 2)}. Alla möter alla i sitt slutspel, resultaten från gruppspelet följer inte med.`
          : "",
      ),
      s.setKind === "time" ? h("p", { id: "timeplan", "aria-live": "polite" }, timeText()) : null,
      locked
        ? null
        : h(
            "div",
            { class: "row" },
            h(
              "button",
              { class: "primary", disabled: !editable, onclick: startGroups },
              "Starta gruppspel",
            ),
          ),
    );
  }

  /** A QR code as SVG, drawn from the module matrix (qrcode.js, server only). */
  function qrSvg(text) {
    const make = globalThis.qrcode;
    if (!make) return null;
    const qr = make(0, "M");
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    let d = "";
    for (let r = 0; r < n; r++)
      for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`;
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${n + 8} ${n + 8}`);
    svg.setAttribute("class", "qr");
    svg.setAttribute("role", "img");
    const bg = document.createElementNS(ns, "rect");
    bg.setAttribute("width", n + 8);
    bg.setAttribute("height", n + 8);
    bg.setAttribute("fill", "#fff");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", "#000");
    svg.append(bg, path);
    return svg;
  }

  const teamLinks = new Map(); // team id -> URL, fetched once per team
  let linksBusy = false;
  function loadTeamLinks() {
    const missing = S.teams.filter((t) => !teamLinks.has(t.id)).map((t) => t.id);
    if (!missing.length || linksBusy) return;
    linksBusy = true;
    access
      .teamLinks(missing)
      .then((links) => {
        for (const [id, url] of Object.entries(links)) teamLinks.set(id, url);
        scheduleRender();
      })
      .catch(() => {})
      .finally(() => (linksBusy = false));
  }

  function copyButton(url) {
    return h(
      "button",
      {
        class: "noprint",
        onclick: async (e) => {
          try {
            await navigator.clipboard.writeText(url);
            e.target.textContent = "Kopierad";
          } catch {
            e.target.textContent = url;
          }
        },
      },
      "Kopiera länk",
    );
  }

  const fold = (x) =>
    x
      .toLocaleLowerCase("sv")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "");

  /** A team with its members (alphabetically) and its QR code; members matching `q` are marked. */
  function qrCard(t, q = "") {
    const url = teamLinks.get(t.id);
    const members = membersOf(t.id).map((name, i) => [
      i ? ", " : "",
      q && fold(name).includes(q) ? h("mark", {}, name) : name,
    ]);
    return h(
      "div",
      { class: "qrcard" },
      h("strong", {}, teamName(t.id)),
      members.length ? h("p", { class: "members" }, members.flat()) : null,
      url ? qrSvg(url) : h("p", { class: "muted" }, "…"),
      url && !overview ? copyButton(url) : null,
    );
  }

  function teamLinksSection() {
    loadTeamLinks();
    // The search keeps only the teams with a child whose name matches.
    const q = fold(search.trim());
    const shown = q
      ? S.teams.filter((t) => membersOf(t.id).some((name) => fold(name).includes(q)))
      : S.teams;
    return h(
      "section",
      { class: "teamlinks" },
      h("h2", {}, "Lagsidor"),
      h(
        "p",
        { class: "muted" },
        "Varje lag har en egen sida med sina spelare, sina matcher och tabellerna. Där kan laget byta namn och, om det är påslaget, rapportera sina resultat.",
      ),
      h(
        "div",
        { class: "row noprint" },
        h(
          "label",
          { class: "grow" },
          "Sök ett barn",
          h("input", {
            id: "search",
            type: "search",
            autocomplete: "off",
            value: search,
            placeholder: "Skriv några bokstäver i namnet",
            oninput: (e) => {
              search = e.target.value;
              render();
            },
            onkeydown: (e) => {
              if (e.key === "Escape" && search) {
                e.preventDefault();
                search = "";
                e.target.value = "";
                render();
              }
            },
          }),
        ),
        h("button", { onclick: () => ((overview = true), render()) }, "Översikt för barnen"),
        h("button", { onclick: () => window.print() }, "Skriv ut QR-koderna"),
      ),
      q && !shown.length ? h("p", { class: "muted noprint" }, "Ingen spelare matchar.") : null,
      h(
        "div",
        { class: "qrs" },
        shown.map((t) => qrCard(t, q)),
      ),
    );
  }

  /** Big QR codes with the teams' members, for the children to find their team and scan it. */
  function overviewSection() {
    loadTeamLinks();
    return h(
      "section",
      { class: "teamlinks overviewbox" },
      h(
        "div",
        { class: "row noprint" },
        h("h2", { class: "grow" }, "Hitta ditt lag och skanna koden"),
        h("button", { onclick: () => ((overview = false), render()) }, "Stäng översikten"),
      ),
      h(
        "div",
        { class: "qrs" },
        S.teams.map((t) => qrCard(t)),
      ),
    );
  }

  function picture(teamId, cls) {
    const src = pictures.get(teamId);
    return src ? h("img", { class: cls, src, alt: "", decoding: "sync" }) : null;
  }

  // One field for the whole visit: a redraw while the phone's camera or
  // picture chooser is open must not lose what comes back.
  const pictureInput = h("input", {
    id: "mypicture",
    type: "file",
    accept: "image/*",
    onchange: () => {
      const file = pictureInput.files?.[0];
      pictureInput.value = "";
      if (file) uploadPicture(myTeam, file);
    },
  });

  function myTeamSection(editable) {
    pictureInput.disabled = !editable;
    return h(
      "section",
      { class: "myteam" },
      h("h2", {}, teamName(myTeam)),
      picture(myTeam, "teampic"),
      myMembers.length
        ? h("p", {}, h("span", { class: "muted" }, "I laget: "), myMembers.join(", "))
        : null,
      S.settings.teamsReport === false
        ? h("p", { class: "muted" }, "Ledarna skriver in resultaten.")
        : null,
      h(
        "div",
        { class: "row" },
        h(
          "label",
          {},
          "Lagets namn",
          h("input", {
            id: "myname",
            value: teamName(myTeam),
            maxlength: 30,
            disabled: !editable,
            onchange: (e) => renameTeam(myTeam, e.target.value),
          }),
        ),
        h(
          "label",
          {},
          pictures.has(myTeam) ? "Byt bild på laget" : "Lägg upp en bild på laget",
          pictureInput,
        ),
        pictures.has(myTeam)
          ? h(
              "button",
              { disabled: !editable, onclick: () => savePicture(myTeam, null) },
              "Ta bort bilden",
            )
          : null,
      ),
      h(
        "p",
        { class: "muted" },
        "Bilden syns för ledarna och de andra lagen, inte för dem som bara tittar. Den raderas tillsammans med turneringen.",
      ),
    );
  }

  function waitingSection() {
    return h(
      "section",
      {},
      h("h2", {}, "Turneringen har inte börjat än"),
      S.teams.length
        ? [
            h("p", { class: "muted" }, "Lagen:"),
            h(
              "ul",
              {},
              S.teams.map((t) => h("li", {}, picture(t.id, "thumb"), teamName(t.id))),
            ),
          ]
        : h("p", { class: "muted" }, "Ledarna gör lagen just nu."),
    );
  }

  const phaseLabel = (m) =>
    m.phase === "group" ? `Grupp ${m.poolId}` : m.phase === "ko" ? m.poolId : `${m.phase}-slutspel`;
  const half = (n) => String(n).replace(".5", "½").replace(/^0½$/, "½");

  /** `lockable`: a leader's row, whose result can be locked and unlocked. */
  function matchRow(m, editable, lockable) {
    const done = T.played(m);
    const locked = isLocked(m);
    const w = done ? T.winner(m) : null;
    const r = T.result(m);
    const sets = m.sets.map((set, i) => {
      const label = m.sets.length > 1 ? ` set ${i + 1}` : "";
      const d = (locked ? null : drafts.get(m.id + "-" + i)) ?? set;
      const mk = (side, v) =>
        h("input", {
          id: `s-${m.id}-${i}-${side}`,
          type: "number",
          min: 0,
          inputmode: "numeric",
          "aria-label": `${side === "h" ? teamName(m.home) : teamName(m.away)}${label}`,
          value: v ?? "",
          disabled: !editable,
        });
      const home = mk("h", d[0]);
      const away = mk("a", d[1]);
      const save = () => setScore(m, i, home.value, away.value);
      home.addEventListener("change", save);
      away.addEventListener("change", save);
      return h("span", { class: "set" }, home, h("span", {}, "–"), away);
    });
    const mine = role === "team" && (m.home === myTeam || m.away === myTeam);
    return h(
      "div",
      { class: "match" + (done ? " done" : "") + (mine ? " mine" : "") },
      h(
        "span",
        { class: "tag" },
        `${phaseLabel(m)} · plan ${m.court}`,
        locked ? h("span", { class: "locked" }, " · 🔒 låst") : null,
        lockable && (locked || done)
          ? h(
              "button",
              {
                "aria-label": `${locked ? "Lås upp" : "Lås"} resultatet ${teamName(m.home)} – ${teamName(m.away)}`,
                onclick: () => saveScore(m, m.sets, !locked),
              },
              locked ? "Lås upp" : "Lås",
            )
          : null,
      ),
      h(
        "span",
        { class: "home" + (w === m.home ? " won" : "") },
        teamName(m.home),
        picture(m.home, "thumb"),
      ),
      h(
        "span",
        { class: "sets" },
        sets,
        h(
          "span",
          { class: "setpoints" },
          done && m.sets.length > 1 ? `${half(r.home)}–${half(r.away)}` : "",
        ),
      ),
      h(
        "span",
        { class: "away" + (w === m.away ? " won" : "") },
        picture(m.away, "thumb"),
        teamName(m.away),
      ),
    );
  }

  /** How long the sets and the whole tournament are (sets on time). */
  function timeText() {
    const s = S.settings;
    const plan = T.timePlan(S.teams.length, s);
    const text =
      `${plan.slots} ${plan.slots === 1 ? "omgång" : "omgångar"} med ${s.sets} set à ${T.duration(plan.minutes)}` +
      (s.pause ? ` och ${T.duration(s.pause)} paus mellan matcherna` : "") +
      `. Hela turneringen tar ${T.duration(plan.total)}.`;
    return plan.fits ? text : `Den totala tiden räcker inte. Kortast möjliga: ${text}`;
  }

  function formatText() {
    const s = S.settings;
    const set = s.setKind === "time" ? T.duration(s.minutes) : `till ${s.target} poäng`;
    return s.sets === 1
      ? `Varje match: 1 set ${set}.`
      : `Varje match: ${s.sets} set, ${set} vardera. Vunnet set ger 1 poäng, oavgjort set ½.`;
  }

  function matchesSection(list, editable, title) {
    const sorted = list.slice().sort((a, b) => a.slot - b.slot || a.court - b.court);
    const done = sorted.filter(T.played).length;
    const all = allMatches().list;
    const firstOpen = all
      .slice()
      .sort((a, b) => a.slot - b.slot)
      .find((m) => !T.played(m))?.slot;
    const children = [
      h("h2", {}, title),
      h("p", {}, formatText()),
      S.settings.setKind === "time" ? h("p", { class: "muted" }, timeText()) : null,
      S.settings.setKind === "time" ? clockRow(isLeader() && editable) : null,
      h(
        "p",
        { class: "muted" },
        `${done} av ${sorted.length} spelade.`,
        editable
          ? " Skriv poängen och gå vidare (Tab eller klick); töm båda rutorna för att ta bort ett resultat."
          : "",
      ),
    ];
    const lockable = isLeader() && editable;
    const open = sorted.filter((m) => T.played(m) && !isLocked(m));
    if (lockable && open.length)
      children.push(
        h(
          "div",
          { class: "row noprint" },
          h(
            "button",
            { id: "lockall", onclick: () => open.forEach((m) => saveScore(m, m.sets, true)) },
            "Lås alla spelade resultat",
          ),
          h(
            "span",
            { class: "muted" },
            "Ett låst resultat kan ingen ändra förrän en ledare låser upp det.",
          ),
        ),
      );
    let slot = null;
    for (const m of sorted) {
      if (m.slot !== slot) {
        slot = m.slot;
        children.push(
          h(
            "div",
            { class: "slot" + (slot === firstOpen ? " now" : "") },
            `Omgång ${slot}`,
            slot === firstOpen ? " · nu" : "",
          ),
        );
      }
      children.push(matchRow(m, editable && mayReport(m), lockable));
    }
    if (!sorted.length) children.push(h("p", { class: "muted" }, "Inga matcher än."));
    return h("section", {}, children);
  }

  function clockRow(controlsOn) {
    const total = S.settings.minutes * 60;
    const left = () => remaining(total);
    return h(
      "div",
      { class: "row clockrow" },
      h("strong", { class: "clock", "aria-live": "off" }, ""),
      controlsOn
        ? [
            h(
              "button",
              {
                onclick: () => {
                  const l = left();
                  if (clockDoc.running || l === 0) return;
                  armSound();
                  clockDoc = { running: true, endsAt: Date.now() + l * 1000, left: l, tid: S.tid };
                  saveClock();
                },
              },
              "Starta",
            ),
            h(
              "button",
              {
                onclick: () => {
                  clockDoc = { running: false, endsAt: 0, left: left(), tid: S.tid };
                  saveClock();
                },
              },
              "Pausa",
            ),
            h(
              "button",
              {
                onclick: () => {
                  clockDoc = { running: false, endsAt: 0, left: total, tid: S.tid };
                  saveClock();
                },
              },
              "Nollställ",
            ),
          ]
        : null,
      h("span", { class: "muted" }, "Klockan är gemensam för alla som har sidan öppen."),
    );
  }

  function remaining(total) {
    if (clockDoc.tid !== S.tid || clockDoc.left === null || clockDoc.left === undefined)
      return total;
    if (!clockDoc.running) return clockDoc.left;
    return Math.max(0, Math.ceil((clockDoc.endsAt - Date.now()) / 1000));
  }

  let lastLeft = null;
  function tick() {
    const el = app.querySelector(".clock");
    if (!el) return;
    const l = remaining(S.settings.minutes * 60);
    el.textContent = `${Math.floor(l / 60)}:${String(l % 60).padStart(2, "0")}`;
    el.classList.toggle("zero", l === 0);
    if (lastLeft !== null && lastLeft > 0 && l === 0 && clockDoc.running) beep();
    lastLeft = l;
  }
  setInterval(tick, 250);

  let audio = null;
  function armSound() {
    try {
      audio ??= new AudioContext();
      audio.resume?.();
    } catch {
      audio = null;
    }
  }
  document.addEventListener("pointerdown", armSound, { once: true });
  function beep() {
    try {
      const osc = audio.createOscillator();
      osc.frequency.value = 880;
      osc.connect(audio.destination);
      osc.start();
      osc.stop(audio.currentTime + 1.2);
    } catch {
      // No sound: the clock shows 0:00 in colour.
    }
  }

  function table(title, rows) {
    return h(
      "div",
      {},
      h("h3", {}, title),
      h(
        "div",
        { class: "scroll" },
        h(
          "table",
          {},
          h(
            "thead",
            {},
            h(
              "tr",
              {},
              ["#", "Lag", "M", "V", "O", "F", "+", "−", "+/−", "P"].map((c) => h("th", {}, c)),
            ),
          ),
          h(
            "tbody",
            {},
            rows.map((r) =>
              h(
                "tr",
                { class: role === "team" && r.teamId === myTeam ? "mine" : "" },
                h("td", {}, r.position),
                h("td", {}, teamName(r.teamId)),
                h("td", {}, r.played),
                h("td", {}, r.won),
                h("td", {}, r.drawn),
                h("td", {}, r.lost),
                h("td", {}, r.for),
                h("td", {}, r.against),
                h("td", {}, r.diff > 0 ? "+" + r.diff : r.diff),
                h("td", { class: "pts" }, half(r.points)),
              ),
            ),
          ),
        ),
      ),
    );
  }

  function koLine(m) {
    const score = T.played(m) ? " " + m.sets.map(([a, b]) => `${a}–${b}`).join(", ") : "";
    const level = T.played(m) && T.winner(m) === null;
    return h(
      "li",
      {},
      `${m.poolId}: ${teamName(m.home)} – ${teamName(m.away)}${score}`,
      level
        ? h(
            "span",
            { class: "warn" },
            " (lika i set och poäng: ändra resultatet med ett avgörande poäng)",
          )
        : "",
    );
  }

  function tablesSection(list, rounds, bronze) {
    const byTeam = teamsById();
    const children = [
      h("h2", {}, "Tabeller"),
      h(
        "p",
        { class: "muted" },
        "M matcher, V vunna, O oavgjorda, F förlorade (efter setpoäng), P poäng: vunnet set 1, oavgjort set ½. Lika poäng avgörs av +/− (poängskillnad), gjorda poäng och inbördes möte.",
      ),
    ];
    const places = finalPlaces(list, rounds, bronze);
    if (places) {
      children.push(
        h(
          "div",
          { class: "podium" },
          h("h3", {}, "Slutplacering"),
          h(
            "ol",
            { class: "places" },
            places.map((id, i) =>
              h("li", { class: i === 0 ? "first" : "" }, picture(id, "thumb"), teamName(id)),
            ),
          ),
        ),
      );
    }
    for (const g of S.groups) {
      const ms = list.filter((m) => m.phase === "group" && m.poolId === g.id);
      children.push(table(`Grupp ${g.id}`, T.standings(g.teamIds, ms, byTeam)));
    }
    const po = S.playoff;
    if (po?.mode === "ab") {
      for (const p of po.pools)
        children.push(
          table(
            `${p.id}-slutspel`,
            T.standings(
              p.teamIds,
              list.filter((m) => m.phase === p.id),
              byTeam,
            ),
          ),
        );
    }
    if (po?.mode === "ko") {
      const lines = rounds.flat().map(koLine);
      if (bronze) lines.push(koLine(bronze));
      children.push(h("h3", {}, "Slutspel"), h("ul", {}, lines));
    }
    return h("section", {}, children);
  }

  function finalPlaces(list, rounds, bronze) {
    if (!list.length || !list.every(T.played)) return null;
    const byTeam = teamsById();
    const po = S.playoff;
    if (S.settings.mode === "groups" && !po) return T.overallRanking(S.groups, list, byTeam);
    if (!po) return null;
    if (po.mode === "ab")
      return po.pools.flatMap((p) =>
        T.standings(
          p.teamIds,
          list.filter((m) => m.phase === p.id),
          byTeam,
        ).map((r) => r.teamId),
      );
    const last = rounds[rounds.length - 1];
    if (last.length !== 1 || T.winner(last[0]) === null) return null;
    const top = [T.winner(last[0]), T.loser(last[0])];
    if (bronze) {
      if (T.winner(bronze) === null) return null;
      top.push(T.winner(bronze), T.loser(bronze));
    }
    return [...top, ...po.ranking.filter((id) => !top.includes(id))];
  }

  function controls(list, editable) {
    const row = [];
    if (S.stage === "groups" && S.settings.mode !== "groups") {
      const ready = groupsDone(list);
      row.push(
        h(
          "button",
          { class: "primary", disabled: !editable || !ready, onclick: startPlayoff },
          S.settings.mode === "ab" ? "Starta A- och B-slutspel" : "Starta slutspel",
        ),
        ready
          ? null
          : h("span", { class: "muted" }, "Alla gruppmatcher behöver ett resultat först."),
      );
    }
    if (S.stage !== "players" && editable) {
      if (confirmRestart) {
        row.push(
          h("span", {}, "Börja om för alla? Lag, matcher och resultat försvinner."),
          h("button", { class: "danger", onclick: restart }, "Ja, börja om"),
          h(
            "button",
            {
              onclick: () => {
                confirmRestart = false;
                render();
              },
            },
            "Avbryt",
          ),
        );
      } else {
        row.push(
          h(
            "button",
            {
              onclick: () => {
                confirmRestart = true;
                render();
              },
            },
            "Börja om",
          ),
        );
      }
    }
    return row.length ? h("div", { class: "row controls noprint" }, row) : "";
  }

  window.addEventListener("beforeunload", (e) => {
    if (mode === "local" && S.teams.length) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  render();
  connect();
}
