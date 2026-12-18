// SPDX-License-Identifier: AGPL-3.0-only
// Two API instances behave as one (P3.16 decision 9): run by
// scripts/two-instances.sh inside the first api container (Node 24: fetch
// and WebSocket built in, no dependencies). A and B are the two instances'
// own addresses, so each request goes where the check says. Development
// tokens (DEV_AUTH) stand in for logins; the check changes one role
// assignment and ends one app session, both its own.
//   node two-instances.mjs '<json: { a, b, clubId, managerId, memberId,
//     roleId, chatId, senderId, receiverId }>'

const input = JSON.parse(process.argv[2] ?? "{}");
for (const key of ["a", "b", "clubId", "managerId", "memberId", "roleId"]) {
  if (!input[key]) throw new Error(`missing ${key}`);
}
const { a, b } = input;
let failures = 0;

async function check(name, fn) {
  try {
    const detail = await fn();
    console.log(`  ok    ${name}${detail ? `: ${detail}` : ""}`);
  } catch (error) {
    failures += 1;
    console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const expect = (condition, message) => {
  if (!condition) throw new Error(message);
};

async function call(base, method, path, { token, body, headers = {} } = {}) {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // not JSON
  }
  return { status: res.status, json, text };
}

/** A development token (a new app session each time) from instance `base`. */
async function token(base, personId) {
  const res = await call(base, "POST", "/dev/tokens", { body: { personId, mfa: true } });
  expect(res.status === 200, `POST /dev/tokens: HTTP ${res.status} ${res.text}`);
  return res.json.accessToken;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(read, done, ms = 3000) {
  const end = Date.now() + ms;
  let value = await read();
  while (!done(value) && Date.now() < end) {
    await sleep(50);
    value = await read();
  }
  return value;
}

/** Opens the real-time connection on instance `base` and collects its events. */
async function connect(base, personToken) {
  const ticket = await call(base, "POST", "/realtime/tickets", { token: personToken });
  expect(ticket.status === 201 || ticket.status === 200, `ticket: HTTP ${ticket.status}`);
  const url = `${base.replace(/^http/, "ws")}/api/v1/realtime?ticket=${encodeURIComponent(ticket.json.ticket)}`;
  const ws = new WebSocket(url);
  const events = [];
  ws.addEventListener("message", (e) => events.push(JSON.parse(String(e.data))));
  await until(
    async () => events,
    (list) => list.some((x) => x.type === "ready"),
    5000,
  );
  expect(
    events.some((x) => x.type === "ready"),
    "the connection did not become ready",
  );
  return { ws, events };
}

const manager = { a: await token(a, input.managerId), b: await token(b, input.managerId) };
const member = { a: await token(a, input.memberId), b: await token(b, input.memberId) };

console.log(`Two API instances: ${a} and ${b}`);

await check("an app session works on both", async () => {
  for (const base of [a, b]) {
    const me = await call(base, "GET", "/me", { token: member.a });
    expect(me.status === 200, `GET /me on ${base}: HTTP ${me.status}`);
  }
  return "GET /me on A and B";
});

await check("a chat message sent through A reaches a client on B", async () => {
  if (!input.chatId) return "skipped: no chat with two active members in the data";
  const receiver = await connect(b, await token(b, input.receiverId));
  try {
    const sent = await call(a, "POST", `/clubs/${input.clubId}/chats/${input.chatId}/messages`, {
      token: await token(a, input.senderId),
      body: { body: "Two instances check" },
    });
    expect(sent.status === 201, `sending: HTTP ${sent.status} ${sent.text}`);
    const events = await until(
      async () => receiver.events,
      (list) => list.some((x) => x.type === "message.created" && x.messageId === sent.json.id),
    );
    expect(
      events.some((x) => x.type === "message.created" && x.messageId === sent.json.id),
      "the event did not arrive on B",
    );
    return `message ${sent.json.id}`;
  } finally {
    receiver.ws.close();
  }
});

await check("a permission change on A counts at once on B, and back", async () => {
  const permissions = async (base) =>
    (await call(base, "GET", `/me/permissions?clubId=${input.clubId}`, { token: member.a })).json;
  const before = await permissions(b);
  expect(before && !before.roleIds.includes(input.roleId), "the member already holds the role");
  const listener = await connect(b, member.b);
  try {
    const given = await call(a, "POST", `/clubs/${input.clubId}/role-assignments`, {
      token: manager.a,
      body: { personId: input.memberId, roleId: input.roleId },
    });
    expect(given.status === 201, `giving the role on A: HTTP ${given.status} ${given.text}`);
    const after = await permissions(b);
    expect(after.roleIds.includes(input.roleId), "B does not see the role on the next request");
    const told = await until(
      async () => listener.events,
      (list) => list.some((x) => x.type === "authz.changed"),
    );
    expect(
      told.some((x) => x.type === "authz.changed"),
      "the open connection on B was not told",
    );
    const ended = await call(
      b,
      "DELETE",
      `/clubs/${input.clubId}/role-assignments/${given.json.id}`,
      { token: manager.b },
    );
    expect(ended.status === 200, `ending the role on B: HTTP ${ended.status} ${ended.text}`);
    const back = await permissions(a);
    expect(!back.roleIds.includes(input.roleId), "A still sees the role on the next request");
    return "given on A, seen on B; ended on B, gone on A";
  } finally {
    listener.ws.close();
  }
});

await check("rate limits count requests to both", async () => {
  // POST /realtime/tickets: 30 a minute per client address. One address
  // for this check, as Caddy forwards it (both instances trust the proxy's
  // X-Forwarded-For).
  const headers = { "x-forwarded-for": `198.51.100.${1 + Math.floor(Math.random() * 250)}` };
  const tickets = await token(a, input.memberId);
  let ok = 0;
  let limited = 0;
  for (let i = 0; i < 40; i++) {
    const res = await call(i % 2 === 0 ? a : b, "POST", "/realtime/tickets", {
      token: tickets,
      headers,
    });
    if (res.status === 429) limited += 1;
    else if (res.status < 300) ok += 1;
  }
  expect(limited > 0, `40 requests, none limited (${ok} served)`);
  expect(ok <= 30, `${ok} served: each instance counted alone`);
  return `${ok} served, ${limited} limited`;
});

await check("an app session revoked on B is refused on A at once", async () => {
  const headers = { "x-client-platform": "android" };
  const session = await token(a, input.memberId);
  const me = await call(a, "GET", "/me", { token: session, headers });
  expect(me.status === 200, `GET /me on A: HTTP ${me.status}`);
  const list = await until(
    async () => (await call(b, "GET", "/me/sessions", { token: session, headers })).json,
    (body) => body?.sessions?.some((s) => s.current),
  );
  const current = list?.sessions?.find((s) => s.current);
  expect(current, "B does not list the session");
  const revoked = await call(b, "DELETE", `/me/sessions/${current.id}`, {
    token: session,
    headers,
  });
  expect(revoked.status === 204, `revoking on B: HTTP ${revoked.status}`);
  const refused = await until(
    () => call(a, "GET", "/me", { token: session, headers }),
    (res) => res.status === 401,
    1000,
  );
  expect(refused.status === 401, `A still serves it: HTTP ${refused.status}`);
  return "refused on A within a second";
});

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
