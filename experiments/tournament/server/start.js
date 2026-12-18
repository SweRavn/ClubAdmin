// SPDX-License-Identifier: AGPL-3.0-only
// The start page: a new tournament, and the ones made in this browser.
{
  const button = document.getElementById("create");
  const error = document.getElementById("error");
  button.addEventListener("click", async () => {
    button.disabled = true;
    error.textContent = "";
    try {
      const res = await fetch("/api/tournaments", { method: "POST" });
      if (!res.ok)
        throw new Error(
          res.status === 429
            ? "För många nya turneringar just nu, försök om en stund."
            : "Servern svarade " + res.status,
        );
      const { id, key } = await res.json();
      location.href = "/t/" + id + "#key=" + key;
    } catch (e) {
      error.textContent = e.message;
      button.disabled = false;
    }
  });
  let mine = [];
  try {
    mine = JSON.parse(localStorage.getItem("tournament-list") || "[]");
  } catch {
    mine = [];
  }
  const list = document.getElementById("mine");
  for (const id of mine) {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = "/t/" + encodeURIComponent(id);
    a.textContent = "Turnering " + id.slice(0, 6);
    li.append(a);
    list.append(li);
  }
  document.getElementById("mine-box").hidden = mine.length === 0;
}
