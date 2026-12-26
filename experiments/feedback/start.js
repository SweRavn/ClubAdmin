// SPDX-License-Identifier: AGPL-3.0-only
// The feedback app's start page: a new session, and those opened in this browser.
{
  const Store = globalThis.FeedbackStore;
  const $ = (id) => document.getElementById(id);
  const MAX_PLAYERS = 100; // as the server (api.mjs)

  const today = new Date();
  $("date").value = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, "0"),
    String(today.getDate()).padStart(2, "0"),
  ].join("-");
  $("leader").value = Store.leaderName();

  $("form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const error = $("error");
    error.textContent = "";
    const players = $("players")
      .value.split("\n")
      .map((x) => x.trim())
      .filter(Boolean);
    if (players.length > MAX_PLAYERS)
      return void (error.textContent = `Det får vara högst ${MAX_PLAYERS} spelare.`);
    if (players.some((x) => x.length > 60))
      return void (error.textContent = "Ett namn är för långt. Skriv en spelare per rad.");
    $("create").disabled = true;
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        body: JSON.stringify({ name: $("name").value, date: $("date").value, players }),
      }).catch(() => {
        throw new Error("Ingen anslutning. Försök igen.");
      });
      if (!res.ok)
        throw new Error(
          {
            400: "Något fält är inte rätt ifyllt.",
            429: "För många nya pass just nu, försök om en stund.",
            507: "Servern är full just nu.",
          }[res.status] ?? "Servern svarade " + res.status,
        );
      const { id, key } = await res.json();
      Store.setLeaderName($("leader").value.trim());
      location.href = "/feedback/" + id + "#key=" + key;
    } catch (err) {
      error.textContent = err.message;
    } finally {
      $("create").disabled = false;
    }
  });

  const showMine = () => {
    const mine = Store.list();
    $("mine").replaceChildren(
      ...mine.map((x) => {
        const li = document.createElement("li");
        const a = document.createElement("a");
        const [kind, key] = String(x.access).split(" ");
        a.href = `/feedback/${encodeURIComponent(x.id)}#${kind === "Leader" ? "key" : "player"}=${key}`;
        a.textContent = x.name + (x.playerName ? ` (${x.playerName})` : "");
        li.append(a, " " + x.date);
        return li;
      }),
    );
    $("mine-box").hidden = !mine.length;
  };
  void Store.tidy().then(showMine);
  // Back from a session: the page may be shown again as it was left.
  addEventListener("pageshow", (e) => e.persisted && showMine());
}
