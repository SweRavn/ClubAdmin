// SPDX-License-Identifier: AGPL-3.0-only
// The session page's connection to the server (api.mjs): who this browser is
// (the key in the link's #fragment), everything it may see, kept up to date
// over a live stream, and messages that wait for coverage and are sent again.
// No drawing here: session.js listens to `onchange`.
{
  const Store = globalThis.FeedbackStore;
  const id = location.pathname.split("/").pop();
  const api = "/api/feedback/" + id;

  const link = new URLSearchParams(location.hash.slice(1));
  let access = null;
  if (link.get("key")) access = "Leader " + link.get("key");
  else if (link.get("player")) access = "Player " + link.get("player");
  if (access) Store.setAccess(id, access);
  else access = Store.access(id);
  // The leaders' key must not follow along when someone shares the page's
  // address. A player's stays: a bookmark, or a parent who gets the address,
  // should open the same chat.
  if (link.get("key")) history.replaceState(history.state, "", location.pathname);
  // Another link to the same session, opened in this tab.
  addEventListener("hashchange", () => location.reload());

  const headers = access ? { authorization: access } : {};

  const F = {
    id,
    /** "connecting", "online", "offline", "denied" (the link opens nothing) or "gone". */
    status: access ? "connecting" : "denied",
    role: null,
    session: null,
    /** Player ID -> { id, name, key?, messages }, in the order they were added. */
    players: new Map(),
    /** Messages not on the server yet: { id, player, text, name, picture, error? }. */
    outbox: [],
    leaderLink: () =>
      location.origin + location.pathname + "#key=" + String(access).replace("Leader ", ""),
    playerLink: (p) => location.origin + location.pathname + "#player=" + p.key,
    /** Called with what changed: the server's event, or { type: "status" | "outbox" }. */
    onchange() {},
  };
  globalThis.Feedback = F;

  const setStatus = (status) => {
    if (F.status === status || F.status === "gone") return;
    F.status = status;
    if (status === "gone") {
      F.players.clear();
      F.outbox = [];
      Store.forget(id);
    }
    F.onchange({ type: "status" });
  };

  /** A request with the key. Throws { status, message } when it is not done (status 0: no answer). */
  F.request = async (method, path, body, timeout = 20_000) => {
    let res;
    try {
      res = await fetch(api + path, {
        method,
        headers,
        body: body === undefined || body instanceof Blob ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
      });
    } catch {
      throw { status: 0, message: "Ingen anslutning. Försök igen om en stund." };
    }
    if (res.ok) return res;
    if (res.status === 404 && !path.includes("/pictures/")) setStatus("gone");
    throw {
      status: res.status,
      message:
        {
          410: "Finns inte längre.",
          413: "För stort.",
          429: "För mycket på en gång. Vänta en minut.",
          507: "Passet är fullt.",
        }[res.status] ?? `Det gick inte (fel ${res.status}).`,
    };
  };

  F.picture = async (player, message) =>
    (await F.request("GET", `/players/${player}/pictures/${message}`, undefined, 60_000)).blob();

  // --- what the server says ----------------------------------------------------------

  let rev = "";
  function remember() {
    const [own] = F.role === "player" ? F.players.values() : [];
    Store.remember({
      id,
      access,
      name: F.session.name,
      date: F.session.date,
      expires: F.session.expires,
      ...(own ? { player: own.id, playerName: own.name } : {}),
    });
  }
  function store(player, message) {
    const p = F.players.get(player);
    if (!p || p.messages.some((m) => m.id === message.id)) return false;
    p.messages.push(message);
    p.messages.sort((a, b) => a.n - b.n);
    return true;
  }
  function hear(e) {
    if (e.type === "gone") return setStatus("gone");
    setStatus("online");
    if (e.rev) rev = e.rev;
    if (e.type === "init") {
      F.role = e.role;
      F.session = e.session;
      F.players = new Map(e.players.map((p) => [p.id, p]));
      remember();
      const have = new Set(e.players.flatMap((p) => p.messages.map((m) => m.id)));
      for (const m of F.outbox.filter((x) => have.has(x.id))) unqueue(m.id);
    } else if (e.type === "session") {
      F.session = e.session;
      remember();
    } else if (e.type === "player") {
      F.players.set(e.player.id, {
        messages: [],
        ...F.players.get(e.player.id),
        ...e.player,
      });
      if (F.role === "player") remember();
    } else if (e.type === "player-gone") {
      if (F.role === "player") return setStatus("gone");
      F.players.delete(e.id);
      for (const m of F.outbox.filter((x) => x.player === e.id)) unqueue(m.id);
    } else if (e.type === "message") {
      unqueue(e.message.id);
      if (!store(e.player, e.message)) return;
    } else if (e.type === "message-gone") {
      const p = F.players.get(e.player);
      if (p) p.messages = p.messages.filter((m) => m.id !== e.id);
    }
    F.onchange(e);
    if (e.type === "init" || e.type === "same") void sendAll();
  }

  // The live stream, read with fetch so that the key goes in a header. A new
  // connection says what it had last (rev) and gets everything only if it
  // missed something.
  let lastHeard = 0;
  let abort = new AbortController();
  let wake = () => {};
  async function stream() {
    let wait = 1000;
    while (F.status !== "gone" && F.status !== "denied") {
      abort = new AbortController();
      try {
        lastHeard = Date.now();
        const res = await fetch(`${api}/events?rev=${encodeURIComponent(rev)}`, {
          headers,
          cache: "no-store",
          signal: abort.signal,
        });
        if (res.status === 404) return setStatus("gone");
        if (res.status === 403) return setStatus("denied");
        if (!res.ok) throw new Error(String(res.status));
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          wait = 1000;
          lastHeard = Date.now();
          buffer += value;
          let i;
          while ((i = buffer.indexOf("\n\n")) >= 0) {
            const event = buffer.slice(0, i);
            buffer = buffer.slice(i + 2);
            if (event.startsWith("data: ")) hear(JSON.parse(event.slice(6)));
          }
        }
      } catch {
        // Lost: try again below.
      }
      setStatus("offline");
      await new Promise((r) => {
        wake = r;
        setTimeout(r, wait);
      });
      wait = Math.min(wait * 2, 15_000);
    }
  }
  // A phone that slept or changed network can keep a dead connection for
  // minutes. The server is heard at least every 25 seconds, so silence means lost.
  const check = (silence) => {
    if (Date.now() - lastHeard > silence) abort.abort();
    wake();
  };
  setInterval(() => check(60_000), 10_000);
  addEventListener("online", () => check(0));
  addEventListener("offline", () => setStatus("offline"));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") check(30_000);
  });

  // --- sending -------------------------------------------------------------------------

  function unqueue(messageId) {
    F.outbox = F.outbox.filter((m) => m.id !== messageId);
    void Store.sent(messageId);
  }

  /** Puts a message in the queue. `picture`: { bytes, w, h }, a JPEG, or null. */
  F.send = ({ player, text, name, picture }) => {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const message = {
      // Made here, so that the server knows a message sent twice.
      id: Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(""),
      session: id,
      access,
      created: Date.now(),
      player,
      text,
      name,
      picture,
    };
    F.outbox.push(message);
    void Store.wait(message);
    F.onchange({ type: "outbox", player });
    void sendAll();
  };
  F.dropWaiting = (messageId) => {
    const m = F.outbox.find((x) => x.id === messageId);
    unqueue(messageId);
    F.onchange({ type: "outbox", player: m?.player });
  };
  F.retry = (messageId) => {
    const m = F.outbox.find((x) => x.id === messageId);
    if (m) delete m.error;
    F.onchange({ type: "outbox", player: m?.player });
    void sendAll();
  };

  let sending = false;
  let retryTimer;
  async function sendAll() {
    if (sending) return;
    sending = true;
    clearTimeout(retryTimer);
    try {
      let m;
      while ((m = F.outbox.find((x) => !x.error)) && F.status !== "gone") {
        const head = JSON.stringify({ text: m.text, name: m.name });
        const body = new Blob(m.picture ? [head, "\n", m.picture.bytes] : [head]);
        try {
          const res = await F.request(
            "PUT",
            `/players/${m.player}/messages/${m.id}`,
            body,
            m.picture ? 110_000 : 20_000,
          );
          const message = await res.json();
          unqueue(m.id);
          store(m.player, message);
          F.onchange({ type: "message", player: m.player, message });
        } catch (e) {
          if (e.status === 410) {
            // The player, or this message, was deleted meanwhile.
            unqueue(m.id);
          } else if (e.status >= 400 && e.status !== 429 && (e.status < 500 || e.status === 507)) {
            m.error = e.message; // trying again by itself would not help
          } else {
            retryTimer = setTimeout(sendAll, e.status === 429 ? 30_000 : 5000);
            return;
          }
          F.onchange({ type: "outbox", player: m.player });
        }
      }
    } finally {
      sending = false;
    }
  }
  addEventListener("online", () => void sendAll());

  F.start = async () => {
    await Store.tidy();
    if (!access) return;
    // Written before the page was closed or reloaded, with this same link.
    const waiting = (await Store.waiting(id)).filter((m) => m.access === access);
    F.outbox = [...waiting, ...F.outbox];
    void stream();
  };
}
