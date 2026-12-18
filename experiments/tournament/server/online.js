// SPDX-License-Identifier: AGPL-3.0-only
// Runs the shared page (shared.js) against server.mjs instead of a claude.ai
// artifact: it offers the small part of the artifact db API that shared.js
// uses (doc().set/onSnapshot, collection().where().onSnapshot) on top of
// this server's documents and its server-sent events, and shows the two
// links of the tournament. The edit key comes in the link's #key= and is
// kept in this browser, so a reload still reports.
{
  const id = location.pathname.split("/").pop();
  const api = "/api/tournaments/" + id;
  const storeKey = "tournament-key:" + id;
  const fromHash = new URLSearchParams(location.hash.slice(1)).get("key");
  let key = fromHash;
  try {
    if (fromHash) localStorage.setItem(storeKey, fromHash);
    key ??= localStorage.getItem(storeKey);
    const mine = JSON.parse(localStorage.getItem("tournament-list") || "[]");
    if (key && !mine.includes(id))
      localStorage.setItem("tournament-list", JSON.stringify([id, ...mine].slice(0, 20)));
  } catch {
    // No storage: the key lasts while the page is open.
  }
  if (fromHash) history.replaceState(null, "", location.pathname);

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
        docs.set(path, structuredClone(body));
        fire(path);
        let res;
        try {
          res = await fetch(api + "/docs/" + path, {
            method: "PUT",
            headers: { "content-type": "application/json", "x-edit-key": key ?? "" },
            body: JSON.stringify(body),
          });
        } catch {
          throw { code: "unavailable", message: "Ingen anslutning" };
        }
        if (res.status === 403)
          throw { code: "invalid_argument", message: "Länken kan bara titta" };
        if (res.status === 429 || res.status >= 500)
          throw { code: "unavailable", message: "Servern svarar inte" };
        if (!res.ok)
          throw { code: "invalid_argument", message: "Kunde inte spara (" + res.status + ")" };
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

  const canWrite = key
    ? fetch(api, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key }),
      })
        .then((r) => r.json())
        .then((v) => v.canWrite === true)
        .catch(() => null)
    : Promise.resolve(false);
  const user = { can: async (name) => (name === "data.write" ? canWrite : null) };
  window.claude = { use: async (name) => (name === "db" ? db : name === "user" ? user : null) };

  // Live documents. EventSource reconnects by itself; every (re)connect
  // starts with the whole tournament.
  const connection = document.createElement("span");
  const events = new EventSource(api + "/events");
  events.addEventListener("init", (e) => {
    docs.clear();
    for (const [p, v] of Object.entries(JSON.parse(e.data).docs)) docs.set(p, v);
    loaded = true;
    connection.textContent = "";
    fire();
  });
  events.onmessage = (e) => {
    const { path, data } = JSON.parse(e.data);
    docs.set(path, data);
    fire(path);
  };
  events.onerror = () => {
    connection.textContent = " Återansluter …";
  };

  // The tournament's links, above the page.
  document.addEventListener("DOMContentLoaded", async () => {
    const main = document.querySelector("main");
    const box = document.createElement("div");
    box.className = "links";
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
    const base = location.origin + location.pathname;
    box.append(row("Länk för att titta", base));
    if (await canWrite)
      box.append(
        row(
          "Länk för att rapportera (bara till dem som ska skriva in resultat)",
          base + "#key=" + key,
        ),
      );
    box.append(connection);
    main.prepend(box);
  });
}
