// SPDX-License-Identifier: AGPL-3.0-only
// The tournament experiment's page: players from a ranking list, even teams,
// group stage, A/B play-offs or a knockout with a final, results and tables.
// Everything lives in `state` (memory only); nothing is stored.

(function () {
  "use strict";

  const T = globalThis.Tournament;

  const MODES = {
    groups: "Bara gruppspel",
    ab: "Gruppspel, sedan A- och B-slutspel (alla mot alla)",
    ko: "Gruppspel, sedan slutspel och final",
  };

  const state = {
    playersText: "",
    teamSize: 4,
    teamCount: "",
    seed: 0,
    teams: [],
    settings: { groups: 1, courts: 2, mode: "ab", koTeams: 4, bronze: true },
    stage: "players", // players | teams | groups | playoff
    groups: [],
    matches: [],
    playoff: null, // { mode: "ab", pools } | { mode: "ko", rounds, bronzeId }
  };

  let matchSeq = 0;
  const nextId = () => "m" + ++matchSeq;
  const app = document.getElementById("app");

  // --- small DOM helpers (text only, never HTML from input) -----------------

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
      if (c === null || c === undefined || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  const teamsById = () => new Map(state.teams.map((t) => [t.id, t]));
  const teamName = (id) => teamsById().get(id)?.name ?? "?";
  const nameSpan = (id) => h("span", { "data-team": id }, teamName(id));

  // --- actions ----------------------------------------------------------------

  function createTeams(reshuffle) {
    const players = T.parsePlayers(state.playersText);
    if (players.length < 2) {
      alert("Skriv in minst två spelare, en per rad, bäst först.");
      return;
    }
    const count = Number(state.teamCount) || T.defaultTeamCount(players.length, state.teamSize);
    if (reshuffle) state.seed++;
    const old = state.teams;
    state.teams = T.makeTeams(players, count, reshuffle ? state.seed : undefined);
    // Keep names the user gave, team by team.
    state.teams.forEach((t, i) => {
      if (old[i] && !/^Lag \d+$/.test(old[i].name)) t.name = old[i].name;
    });
    state.settings.groups = state.teams.length <= 6 ? 1 : 2;
    if (state.teams.length < 4 && state.settings.mode === "ab") state.settings.mode = "groups";
    state.settings.koTeams = state.teams.length >= 4 ? 4 : 2;
    state.stage = "teams";
    render();
  }

  function startGroups() {
    const { groups, courts } = state.settings;
    state.groups = T.makeGroups(state.teams, groups);
    matchSeq = 0;
    state.matches = T.schedule(
      state.groups.map((g) => ({ ...g, phase: "group" })),
      courts,
      1,
      nextId,
    );
    state.playoff = null;
    state.stage = "groups";
    render();
  }

  const groupMatches = () => state.matches.filter((m) => m.phase === "group");
  const groupsDone = () => groupMatches().every(T.played);
  const nextSlot = () => Math.max(0, ...state.matches.map((m) => m.slot)) + 1;

  function startPlayoff() {
    const ranking = T.overallRanking(state.groups, state.matches, teamsById());
    const { mode, courts } = state.settings;
    if (mode === "ab") {
      const { A, B } = T.splitAB(ranking);
      const pools = [
        { id: "A", phase: "A", teamIds: A },
        { id: "B", phase: "B", teamIds: B },
      ].filter((p) => p.teamIds.length >= 2);
      state.matches.push(...T.schedule(pools, courts, nextSlot(), nextId));
      state.playoff = { mode, pools, ranking };
    } else if (mode === "ko") {
      const seeds = ranking.slice(0, state.settings.koTeams);
      state.playoff = { mode, rounds: [], bronzeId: null, ranking };
      addKoRound(T.bracketPairs(seeds));
    }
    state.stage = "playoff";
    render();
  }

  function addKoRound(pairs) {
    const slot = nextSlot();
    const name = T.koRoundName(pairs.length * 2);
    const ids = pairs.map(([home, away], i) => {
      const m = {
        id: nextId(),
        phase: "ko",
        poolId: name,
        round: state.playoff.rounds.length + 1,
        slot: slot + Math.floor(i / state.settings.courts),
        court: (i % state.settings.courts) + 1,
        home,
        away,
        scoreHome: null,
        scoreAway: null,
      };
      state.matches.push(m);
      return m.id;
    });
    state.playoff.rounds.push(ids);
  }

  const byId = (id) => state.matches.find((m) => m.id === id);

  function removeMatches(ids) {
    const gone = new Set(ids);
    state.matches = state.matches.filter((m) => !gone.has(m.id));
  }

  /**
   * Brings the bracket up to date after a result: a round whose matches all
   * have winners gets the next one (and the bronze match after the
   * semifinals); a changed winner rebuilds the rounds after it.
   */
  function advanceKnockout() {
    const po = state.playoff;
    if (!po || po.mode !== "ko") return false;
    let changed = false;
    for (let r = 0; r < po.rounds.length; r++) {
      const winners = po.rounds[r].map((id) => T.winner(byId(id)));
      const complete = winners.every((w) => w !== null);
      const later = po.rounds[r + 1];
      const expected = [];
      for (let i = 0; i + 1 < winners.length; i += 2) expected.push([winners[i], winners[i + 1]]);
      const laterOk =
        later &&
        complete &&
        later.every((id, i) => {
          const m = byId(id);
          return m.home === expected[i][0] && m.away === expected[i][1];
        });
      if (later && !laterOk) {
        removeMatches(po.rounds.slice(r + 1).flat());
        po.rounds = po.rounds.slice(0, r + 1);
        if (po.bronzeId) removeMatches([po.bronzeId]);
        po.bronzeId = null;
        changed = true;
      }
      if (!po.rounds[r + 1] && complete && winners.length > 1) {
        addKoRound(expected);
        changed = true;
      }
    }
    // The bronze match: the semifinals' losers, once both are decided.
    const semis = po.rounds.find((ids) => ids.length === 2);
    if (semis && state.settings.bronze) {
      const losers = semis.map((id) => T.loser(byId(id)));
      const bronze = po.bronzeId ? byId(po.bronzeId) : null;
      if (losers.every((l) => l !== null)) {
        if (!bronze || bronze.home !== losers[0] || bronze.away !== losers[1]) {
          if (bronze) removeMatches([bronze.id]);
          const final = byId(po.rounds[po.rounds.length - 1][0]);
          const m = {
            id: nextId(),
            phase: "ko",
            poolId: "Bronsmatch",
            round: po.rounds.length,
            slot: final.slot,
            court: state.settings.courts >= 2 ? 2 : 1,
            home: losers[0],
            away: losers[1],
            scoreHome: null,
            scoreAway: null,
          };
          if (state.settings.courts < 2) m.slot = final.slot + 1;
          state.matches.push(m);
          po.bronzeId = m.id;
          changed = true;
        }
      } else if (bronze) {
        removeMatches([bronze.id]);
        po.bronzeId = null;
        changed = true;
      }
    }
    return changed;
  }

  function setScore(match, home, away) {
    const parse = (v) => (v.trim() === "" ? null : Number(v));
    const a = parse(home);
    const b = parse(away);
    const valid = (n) => n === null || (Number.isInteger(n) && n >= 0);
    if (!valid(a) || !valid(b)) return;
    if (a === null || b === null) {
      match.scoreHome = null;
      match.scoreAway = null;
    } else {
      match.scoreHome = a;
      match.scoreAway = b;
    }
    if (advanceKnockout()) renderMatches();
    else {
      updateMatchRow(match);
      updateProgress();
    }
    renderTables();
    updateControls();
  }

  function renameTeam(id, name) {
    const team = teamsById().get(id);
    if (!team) return;
    team.name = name.trim() || team.name;
    for (const el of document.querySelectorAll(`[data-team="${id}"]`)) {
      el.textContent = team.name;
    }
    renderTables();
  }

  function restart() {
    if (state.stage !== "players" && !confirm("Börja om? Lag, matcher och resultat försvinner."))
      return;
    Object.assign(state, {
      teams: [],
      stage: "players",
      groups: [],
      matches: [],
      playoff: null,
    });
    render();
  }

  // --- rendering ---------------------------------------------------------------

  const slots = {};

  function render() {
    app.replaceChildren();
    app.append(playersSection());
    if (state.teams.length) app.append(teamsSection());
    slots.controls = h("div");
    slots.matches = h("section");
    slots.tables = h("section");
    if (state.stage === "groups" || state.stage === "playoff") {
      app.append(slots.matches, slots.tables, slots.controls);
      renderMatches();
      renderTables();
    } else {
      app.append(slots.controls);
    }
    renderControls();
  }

  function playersSection() {
    const players = T.parsePlayers(state.playersText);
    const count =
      Number(state.teamCount) ||
      (players.length >= 2 ? T.defaultTeamCount(players.length, state.teamSize) : 0);
    const sizes = count ? T.teamSizes(players.length, count) : [];
    const summary = count
      ? `${players.length} spelare → ${count} lag (${[...new Set(sizes)].sort().reverse().join(" eller ")} spelare per lag)`
      : `${players.length} spelare`;
    const locked = state.stage === "groups" || state.stage === "playoff";
    const info = h("p", { class: "muted" }, summary);
    const update = () => {
      const p = T.parsePlayers(state.playersText);
      const c =
        Number(state.teamCount) ||
        (p.length >= 2 ? T.defaultTeamCount(p.length, state.teamSize) : 0);
      const s = c ? T.teamSizes(p.length, c) : [];
      info.textContent = c
        ? `${p.length} spelare → ${c} lag (${[...new Set(s)].sort().reverse().join(" eller ")} spelare per lag)`
        : `${p.length} spelare`;
    };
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
        value: state.playersText,
        disabled: locked,
        placeholder: "Anna\nBertil\nCecilia\n…",
        oninput: (e) => {
          state.playersText = e.target.value;
          update();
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
            type: "number",
            min: 1,
            max: 12,
            value: state.teamSize,
            disabled: locked,
            onchange: (e) => {
              state.teamSize = Math.max(1, Number(e.target.value) || 4);
              update();
            },
          }),
        ),
        h(
          "label",
          {},
          "Antal lag (tomt = automatiskt)",
          h("input", {
            type: "number",
            min: 2,
            value: state.teamCount,
            disabled: locked,
            onchange: (e) => {
              state.teamCount = e.target.value;
              update();
            },
          }),
        ),
        h(
          "button",
          { class: "primary", disabled: locked, onclick: () => createTeams(false) },
          state.teams.length ? "Skapa lagen igen" : "Skapa lag",
        ),
      ),
      info,
    );
  }

  function teamsSection() {
    const locked = state.stage === "groups" || state.stage === "playoff";
    const s = state.settings;
    const n = state.teams.length;
    const koOptions = [2, 4, 8].filter((k) => k <= n);
    const groupSizes = (() => {
      const g = Math.min(Math.max(1, s.groups), Math.floor(n / 2) || 1);
      return T.teamSizes(n, g);
    })();
    return h(
      "section",
      {},
      h("h2", {}, "2. Lag"),
      h(
        "p",
        { class: "muted" },
        "Klicka på ett lagnamn för att byta namn. Styrka = medelvärdet av spelarnas vikt.",
      ),
      h(
        "div",
        { class: "teams" },
        state.teams.map((t) =>
          h(
            "div",
            { class: "team" },
            h("input", {
              value: t.name,
              "aria-label": "Lagnamn",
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
            type: "number",
            min: 1,
            max: Math.max(1, Math.floor(n / 2)),
            value: s.groups,
            disabled: locked,
            onchange: (e) => {
              s.groups = Math.max(1, Number(e.target.value) || 1);
              render();
            },
          }),
        ),
        h(
          "label",
          {},
          "Planer",
          h("input", {
            type: "number",
            min: 1,
            value: s.courts,
            disabled: locked,
            onchange: (e) => {
              s.courts = Math.max(1, Number(e.target.value) || 1);
            },
          }),
        ),
        h(
          "label",
          {},
          "Efter gruppspelet",
          h(
            "select",
            {
              disabled: locked,
              onchange: (e) => {
                s.mode = e.target.value;
                render();
              },
            },
            Object.entries(MODES).map(([value, label]) =>
              h(
                "option",
                {
                  value,
                  selected: s.mode === value,
                  disabled: (value === "ab" && n < 4) || (value === "ko" && n < 2),
                },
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
                  disabled: locked,
                  onchange: (e) => {
                    s.koTeams = Number(e.target.value);
                    render();
                  },
                },
                koOptions.map((k) =>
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
        s.mode === "ko" && s.koTeams >= 4
          ? h(
              "label",
              {},
              "Bronsmatch",
              h("input", {
                type: "checkbox",
                checked: s.bronze,
                disabled: locked,
                onchange: (e) => {
                  s.bronze = e.target.checked;
                },
              }),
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
      h(
        "div",
        { class: "row" },
        h(
          "button",
          { class: "primary", disabled: locked, onclick: startGroups },
          "Starta gruppspel",
        ),
      ),
    );
  }

  const phaseLabel = (m) =>
    m.phase === "group" ? `Grupp ${m.poolId}` : m.phase === "ko" ? m.poolId : `${m.phase}-slutspel`;

  function matchRow(m) {
    const home = h("input", {
      type: "number",
      min: 0,
      inputmode: "numeric",
      "aria-label": "Poäng hemmalag",
      value: m.scoreHome ?? "",
    });
    const away = h("input", {
      type: "number",
      min: 0,
      inputmode: "numeric",
      "aria-label": "Poäng bortalag",
      value: m.scoreAway ?? "",
    });
    const save = () => setScore(m, home.value, away.value);
    home.addEventListener("change", save);
    away.addEventListener("change", save);
    const row = h(
      "div",
      { class: "match", "data-match": m.id },
      h("span", { class: "tag" }, `${phaseLabel(m)} · plan ${m.court}`),
      h("span", { class: "home" }, nameSpan(m.home)),
      home,
      h("span", {}, "–"),
      away,
      h("span", { class: "away" }, nameSpan(m.away)),
    );
    decorate(row, m);
    return row;
  }

  function decorate(row, m) {
    row.classList.toggle("done", T.played(m));
    const w = T.played(m) && m.scoreHome !== m.scoreAway;
    row.querySelector(".home").classList.toggle("won", w && m.scoreHome > m.scoreAway);
    row.querySelector(".away").classList.toggle("won", w && m.scoreAway > m.scoreHome);
  }

  function updateMatchRow(m) {
    const row = app.querySelector(`[data-match="${m.id}"]`);
    if (row) decorate(row, m);
  }

  function renderMatches() {
    const section = slots.matches;
    const sorted = state.matches.slice().sort((a, b) => a.slot - b.slot || a.court - b.court);
    const done = sorted.filter(T.played).length;
    const children = [
      h("h2", {}, "3. Matcher"),
      h("p", { class: "muted", "data-progress": "" }, progressText(done, sorted.length)),
    ];
    let slot = null;
    for (const m of sorted) {
      if (m.slot !== slot) {
        slot = m.slot;
        children.push(h("div", { class: "slot" }, `Omgång ${slot}`));
      }
      children.push(matchRow(m));
    }
    section.replaceChildren(...children);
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
              ["#", "Lag", "S", "V", "O", "F", "+", "−", "+/−", "P"].map((c) => h("th", {}, c)),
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
                h("td", {}, nameSpan(r.teamId)),
                h("td", {}, r.played),
                h("td", {}, r.won),
                h("td", {}, r.drawn),
                h("td", {}, r.lost),
                h("td", {}, r.for),
                h("td", {}, r.against),
                h("td", {}, r.diff > 0 ? "+" + r.diff : r.diff),
                h("td", {}, r.points),
              ),
            ),
          ),
        ),
      ),
    );
  }

  function renderTables() {
    if (!slots.tables) return;
    const byTeam = teamsById();
    const children = [
      h("h2", {}, "4. Tabeller"),
      h(
        "p",
        { class: "muted" },
        "S spelade, V vunna, O oavgjorda, F förlorade, P poäng (vinst 2, oavgjort 1). Lika poäng avgörs av +/−, gjorda poäng och inbördes möte.",
      ),
    ];
    for (const g of state.groups) {
      const ms = state.matches.filter((m) => m.phase === "group" && m.poolId === g.id);
      children.push(table(`Grupp ${g.id}`, T.standings(g.teamIds, ms, byTeam)));
    }
    const po = state.playoff;
    if (po?.mode === "ab") {
      for (const p of po.pools) {
        const ms = state.matches.filter((m) => m.phase === p.id);
        children.push(table(`${p.id}-slutspel`, T.standings(p.teamIds, ms, byTeam)));
      }
    }
    if (po?.mode === "ko") {
      const list = [];
      for (const ids of po.rounds) {
        for (const id of ids) list.push(koLine(byId(id)));
      }
      if (po.bronzeId) list.push(koLine(byId(po.bronzeId)));
      children.push(h("h3", {}, "Slutspel"), h("ul", {}, list));
    }
    const places = finalPlaces();
    if (places) {
      children.push(
        h("h3", {}, "Slutplacering"),
        h(
          "ol",
          { class: "places" },
          places.map((id, i) => h("li", { class: i === 0 ? "first" : "" }, nameSpan(id))),
        ),
      );
    }
    slots.tables.replaceChildren(...children);
  }

  function koLine(m) {
    const score = T.played(m) ? ` ${m.scoreHome}–${m.scoreAway}` : "";
    const level = T.played(m) && m.scoreHome === m.scoreAway;
    return h(
      "li",
      {},
      `${m.poolId}: `,
      nameSpan(m.home),
      " – ",
      nameSpan(m.away),
      score,
      level ? h("span", { class: "warn" }, " (oavgjort: en vinnare behövs)") : "",
    );
  }

  /** The final order once everything is played, else null. */
  function finalPlaces() {
    if (!state.matches.length || !state.matches.every(T.played)) return null;
    const byTeam = teamsById();
    const po = state.playoff;
    const ranking = T.overallRanking(state.groups, state.matches, byTeam);
    if (state.settings.mode === "groups" && !po) return ranking;
    if (!po) return null;
    if (po.mode === "ab") {
      return po.pools.flatMap((p) =>
        T.standings(
          p.teamIds,
          state.matches.filter((m) => m.phase === p.id),
          byTeam,
        ).map((r) => r.teamId),
      );
    }
    const last = po.rounds[po.rounds.length - 1];
    if (last.length !== 1) return null;
    const final = byId(last[0]);
    if (T.winner(final) === null) return null;
    const top = [T.winner(final), T.loser(final)];
    if (po.bronzeId) {
      const b = byId(po.bronzeId);
      if (T.winner(b) === null) return null;
      top.push(T.winner(b), T.loser(b));
    }
    return [...top, ...po.ranking.filter((id) => !top.includes(id))];
  }

  const progressText = (done, total) =>
    `${done} av ${total} spelade. Skriv poängen och gå vidare (Tab eller klick); töm båda rutorna för att ta bort ett resultat.`;

  function updateProgress() {
    const el = app.querySelector("[data-progress]");
    if (el)
      el.textContent = progressText(state.matches.filter(T.played).length, state.matches.length);
  }

  /**
   * Updates the controls in place: rebuilding them when a score field loses
   * focus would swallow the click on "Starta slutspel" that caused the blur.
   */
  function updateControls() {
    const start = slots.controls?.querySelector("[data-start-playoff]");
    const hint = slots.controls?.querySelector("[data-start-hint]");
    if (start) start.disabled = !groupsDone();
    if (hint) hint.hidden = groupsDone();
  }

  function renderControls() {
    const buttons = [];
    if (state.stage === "groups" && state.settings.mode !== "groups") {
      buttons.push(
        h(
          "button",
          { class: "primary", "data-start-playoff": "", onclick: startPlayoff },
          state.settings.mode === "ab" ? "Starta A- och B-slutspel" : "Starta slutspel",
        ),
        h(
          "span",
          { class: "muted", "data-start-hint": "" },
          "Alla gruppmatcher behöver ett resultat först.",
        ),
      );
    }
    if (state.stage !== "players") {
      buttons.push(h("button", { onclick: restart }, "Börja om"));
    }
    slots.controls.replaceChildren(buttons.length ? h("div", { class: "row" }, buttons) : "");
    updateControls();
  }

  window.addEventListener("beforeunload", (e) => {
    if (state.matches.some(T.played)) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  render();
})();
