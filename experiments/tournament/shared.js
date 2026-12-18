// SPDX-License-Identifier: AGPL-3.0-only
// The shared page (shared.html, published with build-shared.mjs): the same tournament for everyone who opens it. The setup
// (teams, groups, matches) is one document, each result its own document, so
// several people can report at once. Knockout rounds after the first are
// derived from results, never stored. Without the db capability the page
// runs in this tab only.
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
    target: 21,
  };
  const blank = () => ({
    tid: "",
    playersText: "",
    teamSize: 4,
    teamCount: "",
    seed: 0,
    teams: [],
    settings: { ...DEFAULT_SETTINGS },
    stage: "players",
    groups: [],
    matches: [],
    playoff: null,
    seq: 0,
  });

  let S = blank(); // shared setup
  let scores = new Map(); // match id -> { sets, home, away }
  let clockDoc = { running: false, endsAt: 0, left: null, tid: "" };
  let mode = "connecting"; // connecting | shared | local | offline
  let canWrite = true;
  let message = "";
  let confirmRestart = false;
  let db = null;
  const drafts = new Map(); // "matchId-set" -> [home, away], half typed

  const app = document.getElementById("app");
  const status = document.getElementById("status");

  // --- storage --------------------------------------------------------------

  const queues = {};
  /** One write at a time per document; the latest value wins a burst. */
  function write(path, body) {
    if (mode === "local") return;
    if (!db || !canWrite) return;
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
            canWrite = false;
            message = "Du kan se turneringen men inte ändra den.";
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

  const strip = (m) => {
    const { sets, ...rest } = m;
    return rest;
  };

  function saveState() {
    S.matches = S.matches.map(strip);
    write("t/state", JSON.parse(JSON.stringify(S)));
    scheduleRender();
  }

  function saveScore(id, rec) {
    if (rec) scores.set(id, rec);
    else scores.delete(id);
    if (S.tid)
      write("scores/" + S.tid + "_" + id, {
        tid: S.tid,
        mid: id,
        sets: rec ? rec.sets : null,
        home: rec ? rec.home : null,
        away: rec ? rec.away : null,
      });
    scheduleRender();
  }

  function saveClock() {
    write("t/clock", { ...clockDoc });
    tick();
  }

  let unsubScores = null;
  function watchScores(tid) {
    unsubScores?.();
    unsubScores = null;
    scores = new Map();
    if (!db || !tid) return;
    unsubScores = db
      .collection("scores")
      .where("tid", "==", tid)
      .onSnapshot(
        (snap) => {
          const next = new Map();
          for (const d of snap.docs) {
            const v = d.data();
            if (v && v.sets) next.set(v.mid, { sets: v.sets, home: v.home, away: v.away });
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
    let api = null;
    try {
      api = await window.claude?.use?.("db");
    } catch {
      api = null;
    }
    if (!api) {
      mode = "local";
      render();
      return;
    }
    db = api;
    try {
      const user = await window.claude.use("user");
      const can = await user?.can?.("data.write");
      if (can === false) canWrite = false;
    } catch {
      // Not told: a refused write decides.
    }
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
        const v = snap.exists ? snap.data() : null;
        const next = v ? JSON.parse(JSON.stringify(v)) : blank();
        next.settings = { ...DEFAULT_SETTINGS, ...(next.settings ?? {}) };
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
    db.doc("t/clock").onSnapshot((snap) => {
      if (snap.exists) clockDoc = { ...snap.data() };
      tick();
    });
  }

  // --- derived matches --------------------------------------------------------

  const teamsById = () => new Map(S.teams.map((t) => [t.id, t]));
  const teamName = (id) => teamsById().get(id)?.name ?? "?";

  function withSets(m) {
    const r = scores.get(m.id);
    const ok = r && r.home === m.home && r.away === m.away && r.sets?.length === S.settings.sets;
    return { ...m, sets: ok ? r.sets.map((s) => s.slice()) : T.emptySets(S.settings.sets) };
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

  // --- actions ----------------------------------------------------------------

  const newTid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  function createTeams(reshuffle) {
    const players = T.parsePlayers(S.playersText);
    if (players.length < 2) {
      message = "Skriv in minst två spelare, en per rad, bäst först.";
      render();
      return;
    }
    message = "";
    const count = Number(S.teamCount) || T.defaultTeamCount(players.length, S.teamSize);
    if (reshuffle) S.seed++;
    const old = S.teams;
    S.teams = T.makeTeams(players, count, reshuffle ? S.seed : undefined);
    S.teams.forEach((t, i) => {
      if (old[i] && !/^Lag \d+$/.test(old[i].name)) t.name = old[i].name;
    });
    S.settings.groups = S.teams.length <= 6 ? 1 : 2;
    if (S.teams.length < 4 && S.settings.mode === "ab") S.settings.mode = "groups";
    S.settings.koTeams = S.teams.length >= 4 ? 4 : 2;
    S.stage = "teams";
    saveState();
  }

  function nextId() {
    S.seq = (S.seq ?? 0) + 1;
    return "m" + S.seq;
  }

  function startGroups() {
    const { groups, courts, sets } = S.settings;
    S.tid = newTid();
    S.seq = 0;
    S.groups = T.makeGroups(S.teams, groups);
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

  function setScore(m, index, home, away) {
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
    saveScore(m.id, empty ? null : { sets, home: m.home, away: m.away });
  }

  function renameTeam(id, name) {
    const team = S.teams.find((t) => t.id === id);
    if (!team || !name.trim()) return render();
    team.name = name.trim();
    saveState();
  }

  function restart() {
    const keep = { playersText: S.playersText, teamSize: S.teamSize, teamCount: S.teamCount };
    S = { ...blank(), ...keep };
    scores = new Map();
    unsubScores?.();
    confirmRestart = false;
    saveState();
  }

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
    const locked = S.stage === "groups" || S.stage === "playoff";
    const editable = canWrite && (mode === "shared" || mode === "local");
    status.textContent =
      mode === "connecting"
        ? "Hämtar turneringen …"
        : mode === "offline"
          ? "Den delade turneringen går inte att nå just nu."
          : mode === "local"
            ? "Delning är inte tillgänglig här: turneringen finns bara i den här fliken."
            : canWrite
              ? "Delad: alla som öppnar sidan ser samma turnering och kan rapportera resultat."
              : "Delad: du kan se turneringen men inte ändra den.";
    const parts = [];
    if (message) parts.push(h("p", { class: "note" }, message));
    if (mode === "connecting") {
      parts.push(h("section", {}, h("p", { class: "muted" }, "Hämtar turneringen …")));
    } else {
      parts.push(playersSection(locked || !editable));
      if (S.teams.length) parts.push(teamsSection(locked || !editable, editable));
      if (locked) {
        parts.push(matchesSection(list, editable));
        parts.push(tablesSection(list, rounds, bronze));
      }
      parts.push(controls(list, editable));
    }
    app.replaceChildren(...parts);
    if (keep) {
      const el = document.getElementById(keep.id);
      if (el) {
        if ("value" in el && el.tagName !== "SELECT") el.value = keep.value;
        el.focus({ preventScroll: true });
        safe(() => el.setSelectionRange(keep.s, keep.e));
      }
    }
    window.scrollTo(0, y);
    tick();
  }

  function safe(f) {
    try {
      return f();
    } catch {
      return null;
    }
  }

  function summary(text) {
    const p = T.parsePlayers(text);
    const c = Number(S.teamCount) || (p.length >= 2 ? T.defaultTeamCount(p.length, S.teamSize) : 0);
    const s = c ? T.teamSizes(p.length, c) : [];
    return c
      ? `${p.length} spelare → ${c} lag (${[...new Set(s)].sort().reverse().join(" eller ")} spelare per lag)`
      : `${p.length} spelare`;
  }

  function playersSection(locked) {
    const info = h("p", { class: "muted" }, summary(S.playersText));
    return h(
      "section",
      {},
      h("h2", {}, "1. Spelare enligt ranking"),
      h(
        "p",
        { class: "muted" },
        "En spelare per rad, bäst först. Lagen blir så jämna som möjligt: den bästa av N spelare väger N, den sämsta 1, och lagens medelvärden jämnas ut.",
      ),
      h("textarea", {
        id: "players",
        value: S.playersText,
        disabled: locked,
        placeholder: "Anna\nBertil\nCecilia\n…",
        oninput: (e) => (info.textContent = summary(e.target.value)),
        onchange: (e) => {
          S.playersText = e.target.value;
          saveState();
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
            value: S.teamSize,
            disabled: locked,
            onchange: (e) => {
              S.teamSize = Math.max(1, Number(e.target.value) || 4);
              saveState();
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
            value: S.teamCount,
            disabled: locked,
            onchange: (e) => {
              S.teamCount = e.target.value;
              saveState();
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
              if (ta) S.playersText = ta.value;
              createTeams(false);
            },
          },
          S.teams.length ? "Skapa lagen igen" : "Skapa lag",
        ),
      ),
      info,
    );
  }

  function teamsSection(locked, editable) {
    const s = S.settings;
    const n = S.teams.length;
    const set = (k, v, redraw = true) => {
      s[k] = v;
      if (redraw) saveState();
      else saveState();
    };
    const groupSizes = T.teamSizes(n, Math.min(Math.max(1, s.groups), Math.floor(n / 2) || 1));
    return h(
      "section",
      {},
      h("h2", {}, "2. Lag"),
      h(
        "p",
        { class: "muted" },
        "Byt namn genom att skriva i namnrutan. Styrka = medelvärdet av spelarnas vikt.",
      ),
      h(
        "div",
        { class: "teams" },
        S.teams.map((t) =>
          h(
            "div",
            { class: "team" },
            h("input", {
              id: "name-" + t.id,
              value: t.name,
              "aria-label": "Lagnamn",
              disabled: !editable,
              onchange: (e) => renameTeam(t.id, e.target.value),
            }),
            h("div", { class: "tag" }, `Styrka ${t.strength} · ${t.players.length} spelare`),
            h(
              "ol",
              {},
              t.players.map((p) => h("li", { value: p.rank }, p.name)),
            ),
          ),
        ),
      ),
      h(
        "div",
        { class: "row" },
        h(
          "button",
          { disabled: locked, onclick: () => createTeams(true) },
          "Blanda om (andra lika jämna lag)",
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
          ? h(
              "label",
              {},
              "Minuter per set",
              h("input", {
                id: "minutes",
                type: "number",
                min: 1,
                value: s.minutes,
                disabled: locked,
                onchange: (e) => set("minutes", Math.max(1, Number(e.target.value) || 10)),
              }),
            )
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

  const phaseLabel = (m) =>
    m.phase === "group" ? `Grupp ${m.poolId}` : m.phase === "ko" ? m.poolId : `${m.phase}-slutspel`;
  const half = (n) => String(n).replace(".5", "½").replace(/^0½$/, "½");

  function matchRow(m, editable) {
    const done = T.played(m);
    const w = done ? T.winner(m) : null;
    const r = T.result(m);
    const sets = m.sets.map((set, i) => {
      const label = m.sets.length > 1 ? ` set ${i + 1}` : "";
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
      const d = drafts.get(m.id + "-" + i) ?? set;
      const home = mk("h", d[0]);
      const away = mk("a", d[1]);
      const save = () => setScore(m, i, home.value, away.value);
      home.addEventListener("change", save);
      away.addEventListener("change", save);
      return h("span", { class: "set" }, home, h("span", {}, "–"), away);
    });
    return h(
      "div",
      { class: "match" + (done ? " done" : "") },
      h("span", { class: "tag" }, `${phaseLabel(m)} · plan ${m.court}`),
      h("span", { class: "home" + (w === m.home ? " won" : "") }, teamName(m.home)),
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
      h("span", { class: "away" + (w === m.away ? " won" : "") }, teamName(m.away)),
    );
  }

  function formatText() {
    const s = S.settings;
    const set = s.setKind === "time" ? `${s.minutes} min` : `till ${s.target} poäng`;
    return s.sets === 1
      ? `Varje match: 1 set ${set}.`
      : `Varje match: ${s.sets} set, ${set} vardera. Vunnet set ger 1 poäng, oavgjort set ½.`;
  }

  function matchesSection(list, editable) {
    const sorted = list.slice().sort((a, b) => a.slot - b.slot || a.court - b.court);
    const done = sorted.filter(T.played).length;
    const firstOpen = sorted.find((m) => !T.played(m))?.slot;
    const children = [
      h("h2", {}, "3. Matcher"),
      h("p", {}, formatText()),
      S.settings.setKind === "time" ? clockRow(editable) : null,
      h(
        "p",
        { class: "muted" },
        `${done} av ${sorted.length} spelade. Skriv poängen och gå vidare (Tab eller klick); töm båda rutorna för att ta bort ett resultat.`,
      ),
    ];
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
      children.push(matchRow(m, editable));
    }
    return h("section", {}, children);
  }

  function clockRow(editable) {
    const total = S.settings.minutes * 60;
    const left = () => remaining(total);
    return h(
      "div",
      { class: "row clockrow" },
      h("strong", { class: "clock", "aria-live": "off" }, ""),
      h(
        "button",
        {
          disabled: !editable,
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
          disabled: !editable,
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
          disabled: !editable,
          onclick: () => {
            clockDoc = { running: false, endsAt: 0, left: total, tid: S.tid };
            saveClock();
          },
        },
        "Nollställ",
      ),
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
                {},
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
            " (lika i set och poäng: ändra resultatet med en avgörande boll)",
          )
        : "",
    );
  }

  function tablesSection(list, rounds, bronze) {
    const byTeam = teamsById();
    const children = [
      h("h2", {}, "4. Tabeller"),
      h(
        "p",
        { class: "muted" },
        "M matcher, V vunna, O oavgjorda, F förlorade (efter setpoäng), P poäng: vunnet set 1, oavgjort set ½. Lika poäng avgörs av +/− (bollpoäng), gjorda poäng och inbördes möte.",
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
            places.map((id, i) => h("li", { class: i === 0 ? "first" : "" }, teamName(id))),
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
    return row.length ? h("div", { class: "row controls" }, row) : "";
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
