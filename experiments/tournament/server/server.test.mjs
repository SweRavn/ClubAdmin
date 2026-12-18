// SPDX-License-Identifier: AGPL-3.0-only
// The standalone server's API: create, report with the key, watch without it,
// live events, and data kept across a restart.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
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

test("a tournament: report with the key, watch without it, kept across a restart", async () => {
  let base = await start();
  const page = await fetch(base + "/");
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy"), /default-src 'self'/);

  const created = await fetch(base + "/api/tournaments", { method: "POST" });
  assert.equal(created.status, 201);
  const { id, key } = await created.json();
  assert.equal((await fetch(base + "/t/" + id)).status, 200);
  assert.equal((await fetch(base + "/t/unknown123456789")).status, 404);

  // Live events: the whole tournament first, then each change.
  const ctrl = new AbortController();
  const events = await fetch(`${base}/api/tournaments/${id}/events`, { signal: ctrl.signal });
  const reader = events.body.getReader();
  const next = async () => new TextDecoder().decode((await reader.read()).value);
  assert.match(await next(), /event: init\ndata: \{"docs":\{\}\}/);

  const put = (path, body, k) =>
    fetch(`${base}/api/tournaments/${id}/docs/${path}`, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-edit-key": k },
      body: JSON.stringify(body),
    });
  assert.equal((await put("t/state", { stage: "teams" }, "wrong-key-wrong-key")).status, 403);
  assert.equal((await put("other/doc", {}, key)).status, 400);
  assert.equal((await put("t/state", { stage: "teams" }, key)).status, 204);
  assert.deepEqual(JSON.parse((await next()).replace(/^data: /, "")), {
    path: "t/state",
    data: { stage: "teams" },
  });
  assert.equal((await put("scores/abc_m1", { tid: "abc", sets: [[21, 15]] }, key)).status, 204);
  ctrl.abort();

  const check = async (k) =>
    (
      await (
        await fetch(`${base}/api/tournaments/${id}`, {
          method: "POST",
          body: JSON.stringify({ key: k }),
        })
      ).json()
    ).canWrite;
  assert.equal(await check(key), true);
  assert.equal(await check("wrong-key-wrong-key"), false);

  await stop();
  base = await start();
  const again = await fetch(`${base}/api/tournaments/${id}/events`, {
    signal: AbortSignal.timeout(2000),
  });
  const text = new TextDecoder().decode((await again.body.getReader().read()).value);
  assert.match(text, /"t\/state":\{"stage":"teams"\}/);
  assert.match(text, /"scores\/abc_m1"/);
  await again.body.cancel().catch(() => {});
});
