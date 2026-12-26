// SPDX-License-Identifier: AGPL-3.0-only
// Connects the shared page (shared.js) to server.mjs: a small document
// database (window.tournamentDb: doc().set/onSnapshot,
// collection().where().onSnapshot) on top of this server's documents and its live stream, and tells the page its role
// (window.tournamentAccess). A link's key comes in the #fragment (#key= for
// leaders, #team= for a team) and is kept in this browser, so a reload keeps
// the role; the newest link opened wins.
{
  const id = location.pathname.split("/").pop();
  const api = "/api/tournaments/" + id;
  const storeKey = "tournament-access:" + id;
  const hash = new URLSearchParams(location.hash.slice(1));
  let creds = {};
  try {
    creds = JSON.parse(localStorage.getItem(storeKey) || "{}");
  } catch {
    creds = {};
  }
  if (hash.get("key")) creds = { key: hash.get("key") };
  else if (hash.get("team")) creds = { team: hash.get("team") };
  try {
    localStorage.setItem(storeKey, JSON.stringify(creds));
    if (creds.key) {
      const mine = JSON.parse(localStorage.getItem("tournament-list") || "[]");
      if (!mine.includes(id))
        localStorage.setItem("tournament-list", JSON.stringify([id, ...mine].slice(0, 20)));
    }
  } catch {
    // No storage: the role lasts while the page is open.
  }
  if (location.hash) history.replaceState(null, "", location.pathname);

  const headers = {};
  if (creds.key) headers.authorization = "Leader " + creds.key;
  else if (creds.team) headers.authorization = "Team " + creds.team;

  const docs = new Map();
  let loaded = false;
  const docListeners = new Map();
  const queryListeners = new Set();
  const snap = (path) => {
    const v = docs.get(path);
    return {
      id: path.split("/").pop(),
      exists: v !== undefined,
      data: () => (v === undefined ? undefined : structuredClone(v)),
      metadata: { fromCache: false, hasPendingWrites: false },
    };
  };
  const query = (l) => {
    const list = [...docs.keys()]
      .filter((p) => p.startsWith(l.collection + "/") && docs.get(p)?.[l.field] === l.value)
      .sort()
      .map(snap);
    return {
      docs: list,
      size: list.length,
      empty: !list.length,
      docChanges: () => [],
      metadata: { fromCache: false },
    };
  };
  const fire = (path) => {
    if (!loaded) return;
    for (const [p, fns] of docListeners)
      if (path === undefined || p === path) for (const fn of fns) fn(snap(p));
    for (const l of queryListeners)
      if (path === undefined || path.startsWith(l.collection + "/")) l.fn(query(l));
  };

  const db = {
    doc: (path) => ({
      path,
      async set(body) {
        const before = docs.get(path);
        const mine = structuredClone(body);
        docs.set(path, mine);
        fire(path);
        // Refused: show what the server has again, unless it has sent something newer.
        const undo = () => {
          if (docs.get(path) !== mine) return;
          if (before === undefined) docs.delete(path);
          else docs.set(path, before);
          fire(path);
        };
        let res;
        try {
          res = await fetch(api + "/docs/" + path, {
            method: "PUT",
            headers: { "content-type": "application/json", ...headers },
            body: JSON.stringify(body),
          });
        } catch {
          throw { code: "unavailable", message: "Ingen anslutning" };
        }
        if (res.status === 403) {
          undo();
          throw {
            code: "invalid_argument",
            message: path.startsWith("scores/")
              ? "resultatet är låst, eller så får bara ledare skriva in det"
              : "inte tillåtet för den här länken",
          };
        }
        if (res.status === 429 || res.status >= 500)
          throw { code: "unavailable", message: "Servern svarar inte" };
        if (!res.ok) {
          undo();
          throw { code: "invalid_argument", message: "fel " + res.status };
        }
      },
      onSnapshot(fn) {
        const set = docListeners.get(path) ?? new Set();
        docListeners.set(path, set);
        set.add(fn);
        if (loaded) queueMicrotask(() => fn(snap(path)));
        return () => set.delete(fn);
      },
    }),
    collection: (collection) => ({
      where: (field, _op, value) => ({
        onSnapshot(fn) {
          const l = { collection, field, value, fn };
          queryListeners.add(l);
          if (loaded) queueMicrotask(() => fn(query(l)));
          return () => queryListeners.delete(l);
        },
      }),
    }),
  };

  const base = location.origin + location.pathname;
  const role = fetch(api + "/access", { headers })
    .then((r) => r.json())
    .catch(() => ({ role: "viewer" }));
  window.tournamentAccess = role.then((who) => ({
    role: who.role,
    team: who.team,
    async teamLinks(teams) {
      const r = await fetch(api + "/team-links?teams=" + teams.join(","), { headers });
      if (!r.ok) throw new Error("team links " + r.status);
      const keys = await r.json();
      return Object.fromEntries(Object.entries(keys).map(([t, k]) => [t, base + "#team=" + k]));
    },
    teamLink: true,
  }));
  window.tournamentDb = db;

  // The live stream: server-sent events read with fetch, so the key goes in
  // a header (never in the URL). Every (re)connect starts with the whole
  // tournament as this role may see it.
  const box = document.createElement("div");
  box.className = "links noprint";
  box.hidden = true;
  const connection = document.createElement("span");
  connection.className = "muted";
  box.append(connection);
  let isLeader = false;
  const showConnection = (text) => {
    connection.textContent = text;
    box.hidden = !isLeader && !text;
  };
  function handle(event) {
    let type = "message";
    let data = "";
    for (const line of event.split("\n")) {
      if (line.startsWith("event: ")) type = line.slice(7);
      else if (line.startsWith("data: ")) data += line.slice(6);
    }
    if (!data) return;
    const v = JSON.parse(data);
    if (type === "init") {
      docs.clear();
      for (const [p, d] of Object.entries(v.docs)) docs.set(p, d);
      loaded = true;
      fire();
    } else {
      docs.set(v.path, v.data);
      fire(v.path);
    }
  }
  async function stream() {
    for (let wait = 1000; ; wait = Math.min(wait * 2, 15000)) {
      try {
        const res = await fetch(api + "/events", { headers, cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        showConnection("");
        wait = 1000;
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          let i;
          while ((i = buffer.indexOf("\n\n")) >= 0) {
            handle(buffer.slice(0, i));
            buffer = buffer.slice(i + 2);
          }
        }
      } catch {
        // Lost or refused: try again below.
      }
      showConnection("Återansluter …");
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  stream();

  // Leaders get the tournament's links above the page.
  document.addEventListener("DOMContentLoaded", async () => {
    document.querySelector("main").prepend(box);
    if ((await role).role !== "leader") return;
    isLeader = true;
    box.hidden = false;
    const row = (label, url) => {
      const p = document.createElement("p");
      const input = document.createElement("input");
      input.readOnly = true;
      input.value = url;
      input.setAttribute("aria-label", label);
      input.addEventListener("focus", () => input.select());
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Kopiera";
      button.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(url);
          button.textContent = "Kopierad";
        } catch {
          input.focus();
        }
      });
      const span = document.createElement("span");
      span.textContent = label;
      p.append(span, input, button);
      return p;
    };
    box.prepend(
      row("Länk för att titta (resultat och tabeller)", base),
      row("Ledarlänk: ser och kan ändra allt. Bara till ledare.", base + "#key=" + creds.key),
    );
  });
}
