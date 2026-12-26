// SPDX-License-Identifier: AGPL-3.0-only
// What the feedback app keeps in this browser: the links that were opened
// here, a leader's name, what has been read and messages still waiting to be
// sent. All of it about a session is removed when the session is. Works
// without storage too (private browsing): then it lasts while the page is open.
{
  const read = (area, key, otherwise) => {
    try {
      return JSON.parse(area().getItem(key)) ?? otherwise;
    } catch {
      return otherwise;
    }
  };
  const write = (area, key, value) => {
    try {
      if (value === null) area().removeItem(key);
      else area().setItem(key, JSON.stringify(value));
    } catch {
      // No storage, or it is full.
    }
  };
  const local = () => localStorage;
  const tab = () => sessionStorage;
  const accessKey = (id) => "feedback-access:" + id;
  const readKey = (id) => "feedback-read:" + id;

  // --- messages waiting to be sent: IndexedDB, since pictures do not fit elsewhere ----

  let opened;
  const database = () =>
    (opened ??= new Promise((resolve, reject) => {
      const r = indexedDB.open("feedback", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("outbox", { keyPath: "id" });
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    }));
  async function outbox(mode, use) {
    try {
      const db = await database();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("outbox", mode);
        const r = use(tx.objectStore("outbox"));
        tx.oncomplete = () => resolve(r?.result);
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    } catch {
      return undefined;
    }
  }

  const list = () => read(local, "feedback-list", []);

  globalThis.FeedbackStore = {
    /** The role in this session: this tab's link first, then the newest one opened here. */
    access: (id) => read(tab, accessKey(id), null) ?? read(local, accessKey(id), null),
    setAccess(id, access) {
      write(tab, accessKey(id), access);
      write(local, accessKey(id), access);
    },
    leaderName: () => read(local, "feedback-leader-name", ""),
    setLeaderName: (name) => write(local, "feedback-leader-name", name),
    /** Player ID -> the number of the last message read here. */
    readMarks: (id) => read(local, readKey(id), {}),
    setReadMarks: (id, marks) => write(local, readKey(id), marks),

    /** Sessions opened here: { id, access, name, date, expires, player? }, newest first. */
    list,
    remember(entry) {
      const same = (x) => x.id === entry.id && x.player === entry.player;
      const before = list();
      const i = before.findIndex(same);
      if (i >= 0) before[i] = entry;
      else before.unshift(entry);
      write(local, "feedback-list", before.slice(0, 50));
    },

    waiting: async (id) =>
      ((await outbox("readonly", (o) => o.getAll())) ?? [])
        .filter((x) => x.session === id)
        .sort((a, b) => a.created - b.created),
    wait: (message) => outbox("readwrite", (o) => o.put(message)),
    sent: (messageId) => outbox("readwrite", (o) => o.delete(messageId)),

    /** The session (or one player's link to it) is gone: so is everything about it here. */
    async forget(id) {
      write(tab, accessKey(id), null);
      write(local, accessKey(id), null);
      write(local, readKey(id), null);
      write(
        local,
        "feedback-list",
        list().filter((x) => x.id !== id),
      );
      const all = (await outbox("readonly", (o) => o.getAll())) ?? [];
      for (const m of all) if (m.session === id) await this.sent(m.id);
    },
    /** Sessions whose time is out, also when nobody opened them again. */
    async tidy() {
      for (const x of list()) if (x.expires <= Date.now()) await this.forget(x.id);
    },
  };
}
