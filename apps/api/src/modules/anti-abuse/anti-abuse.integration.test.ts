// SPDX-License-Identifier: AGPL-3.0-only
// Challenges and the limit per email domain through the HTTP API (S.1 part
// B, ADR 0018): who meets a challenge on the four sign-up and joining
// routes, that a solution works once and only where it was issued, the
// budget of clients without JavaScript, the operators' address ranges.

import { createHash } from "node:crypto";

import { createTestDatabase, type TestDatabase } from "@clubadmin/db/testing";
import {
  type Challenge,
  CHALLENGE_SOLUTION_HEADER,
  CHALLENGE_UNAVAILABLE_HEADER,
  ProblemDetailsSchema,
  solveChallenge,
  type SuspiciousNetwork,
  uuidv7,
} from "@clubadmin/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  buildClub,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "../../testing/builders.ts";
import {
  devToken,
  type FakeIssuer,
  startFakeIssuer,
  TEST_AUDIENCE,
  TEST_DEV_AUTH_KEY,
} from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";

let t: TestDatabase;
let s: CoreServices;
/** Everyone's first requests are fine: only new accounts and listed networks are suspicious. */
let app: TestApp;
let club: BuiltClub;
let operator: BuiltPerson;

const env = (extra: Record<string, string> = {}) => ({
  NODE_ENV: "development",
  DATABASE_URL: t.url("app"),
  DEV_AUTH: "true",
  DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
  CLUB_CREATION: "open",
  ...NO_RATE_LIMITS,
  RATE_LIMIT_NAMESPACE: `test-${uuidv7()}`,
  ANTI_ABUSE_CHALLENGE: "on",
  ANTI_ABUSE_CHALLENGE_BITS: "2",
  ANTI_ABUSE_SOFT_ACCOUNT_MAX: "100",
  ANTI_ABUSE_SOFT_IP_MAX: "100",
  ...extra,
});

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  club = await buildClub(s);
  operator = await buildPerson(s);
  await t.query("admin", "INSERT INTO platform_operators (person_id) VALUES ($1)", [operator.id]);
  app = await createTestApp(env());
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

/** A person whose account was made two hours ago (its ID says when). */
async function established(email?: string): Promise<BuiltPerson> {
  const person = await buildPerson(s, email ? { email } : {});
  const time = (Date.now() - 2 * 3_600_000).toString(16).padStart(12, "0");
  const id = `${time.slice(0, 8)}-${time.slice(8)}${uuidv7().slice(13)}`;
  await t.query("admin", "UPDATE accounts SET id = $1 WHERE person_id = $2", [id, person.id]);
  return person;
}

interface CallOptions {
  body?: unknown;
  headers?: Record<string, string>;
  ip?: string;
  mfa?: boolean;
  target?: TestApp;
}

async function api(
  personId: string | null,
  method: "GET" | "POST" | "DELETE",
  url: string,
  options: CallOptions = {},
) {
  const token = personId ? await devToken(personId, { mfa: options.mfa ?? false }) : null;
  return (options.target ?? app).app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      remoteAddress: options.ip ?? "198.51.100.1",
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...options.headers },
      ...(options.body === undefined ? {} : { payload: options.body as Record<string, unknown> }),
    });
}
type Answer = Awaited<ReturnType<typeof api>>;

const newClub = () => {
  const slug = `klubb-${uuidv7().slice(-12)}`;
  return { name: `Klubb ${slug}`, slug, country: "SE" };
};
const challengeIn = (res: Answer): Challenge => {
  expect(res.statusCode).toBe(428);
  const problem = ProblemDetailsSchema.parse(res.json());
  expect(problem).toMatchObject({
    detail: "challenge_required",
    challenge: { bits: 2, rounds: 4 },
  });
  return problem.challenge!;
};
const solved = async (challenge: Challenge) => ({
  [CHALLENGE_SOLUTION_HEADER]: await solveChallenge(challenge, (data) =>
    Promise.resolve(new Uint8Array(createHash("sha256").update(data).digest()).buffer),
  ),
});

const ROUTES: Record<
  string,
  (personId: string) => { url: string; body: unknown; status: number | null }
> = {
  "creating a club": () => ({ url: "/clubs", body: newClub(), status: 201 }),
  "asking to join": (personId) => ({
    url: `/clubs/${club.id}/join-requests`,
    body: { personIds: [personId] },
    status: 201,
  }),
  // An unknown code: past the challenge, the service's own answer.
  "accepting an invitation": () => ({
    url: "/invitations/accept",
    body: { code: "ZZZZZZZZ" },
    status: null,
  }),
};

describe("challenges on sign-up and joining", () => {
  for (const [name, route] of Object.entries(ROUTES)) {
    it(`${name}: a new account solves one, an established account does not`, async () => {
      const passes = (res: Answer, status: number | null) =>
        status === null
          ? expect(res.statusCode).not.toBe(428)
          : expect(res.statusCode).toBe(status);
      const before = await established();
      const old = route(before.id);
      passes(await api(before.id, "POST", old.url, { body: old.body }), old.status);

      const { id } = await buildPerson(s);
      const { url, body, status } = route(id);
      const challenge = challengeIn(await api(id, "POST", url, { body }));
      const headers = await solved(challenge);
      passes(await api(id, "POST", url, { body, headers }), status);
      // Used up.
      challengeIn(await api(id, "POST", url, { body, headers }));
    });
  }

  it("the public lookup: only from a suspicious address, without an account", async () => {
    const url = "/invitations/lookup?code=ZZZZZZZZ";
    const target = await createTestApp(env({ ANTI_ABUSE_SOFT_IP_MAX: "2" }));
    try {
      const look = (ip: string, headers = {}) => api(null, "GET", url, { ip, headers, target });
      for (let i = 0; i < 2; i += 1) expect((await look("192.0.2.1")).statusCode).not.toBe(428);
      const challenge = challengeIn(await look("192.0.2.1"));
      expect((await look("192.0.2.2")).statusCode).not.toBe(428);
      // A phone that changed networks may still use its solution.
      const headers = await solved(challenge);
      expect((await look("192.0.2.3", headers)).statusCode).not.toBe(428);
      // One IPv6 customer is one address.
      for (const n of [1, 2]) {
        expect((await look(`2001:db8::${n}`)).statusCode).not.toBe(428);
      }
      challengeIn(await look("2001:db8::3"));
      // A rejected token does not get around it.
      challengeIn(await look("192.0.2.1", { authorization: "Bearer nonsense" }));
    } finally {
      await target.close();
    }
  });

  it("counts an account's requests over the soft limit", async () => {
    const target = await createTestApp(env({ ANTI_ABUSE_SOFT_ACCOUNT_MAX: "1" }));
    try {
      const { id } = await established();
      const accept = (ip: string) =>
        api(id, "POST", "/invitations/accept", { body: { code: "ZZZZZZZZ" }, ip, target });
      expect((await accept("192.0.2.10")).statusCode).not.toBe(428);
      challengeIn(await accept("192.0.2.11"));
    } finally {
      await target.close();
    }
  });

  it("takes a solution only for the route and account it was issued for", async () => {
    const [a, b] = [await buildPerson(s), await buildPerson(s)];
    const create = (id: string, headers = {}) =>
      api(id, "POST", "/clubs", { body: newClub(), headers });
    const headers = await solved(challengeIn(await create(a.id)));
    challengeIn(await create(b.id, headers));
    challengeIn(
      await api(a.id, "POST", `/clubs/${club.id}/join-requests`, {
        body: { personIds: [a.id] },
        headers,
      }),
    );
    // Neither used it up.
    expect((await create(a.id, headers)).statusCode).toBe(201);
    // Tampered with, or made up.
    const fresh = await solved(challengeIn(await create(b.id)));
    const value = fresh[CHALLENGE_SOLUTION_HEADER];
    for (const bad of [value.replace(".2.4.", ".1.4."), "x~1.2.3.4", value.split("~")[0]!]) {
      challengeIn(await create(b.id, { [CHALLENGE_SOLUTION_HEADER]: bad }));
    }
  });

  it("lets a few requests per hour through from clients without JavaScript", async () => {
    const target = await createTestApp(env({ RATE_LIMIT_UNCHALLENGED_ACCOUNT_MAX: "2" }));
    try {
      const { id } = await buildPerson(s);
      const accept = () =>
        api(id, "POST", "/invitations/accept", {
          body: { code: "ZZZZZZZZ" },
          headers: { [CHALLENGE_UNAVAILABLE_HEADER]: "1" },
          target,
        });
      for (let i = 0; i < 2; i += 1) expect((await accept()).statusCode).not.toBe(428);
      challengeIn(await accept());
    } finally {
      await target.close();
    }
  });

  it("is off with ANTI_ABUSE_CHALLENGE=off and never touches other routes", async () => {
    const { id } = await buildPerson(s);
    expect((await api(id, "GET", "/me")).statusCode).toBe(200);
    const target = await createTestApp(env({ ANTI_ABUSE_CHALLENGE: "off" }));
    try {
      expect((await api(id, "POST", "/clubs", { body: newClub(), target })).statusCode).toBe(201);
    } finally {
      await target.close();
    }
  });

  it("logs reasons, never addresses", () => {
    const issued = app.logs.filter((line) => line.msg === "challenge issued");
    expect(issued.length).toBeGreaterThan(0);
    for (const line of issued)
      expect(line).toMatchObject({ reasons: expect.any(Array) as unknown });
    expect(JSON.stringify(issued)).not.toContain("198.51.100.1");
  });
});

describe("the operators' suspicious networks", () => {
  const ops = (method: "GET" | "POST" | "DELETE", url = "", body?: unknown) =>
    api(operator.id, method, `/ops/suspicious-networks${url}`, {
      mfa: true,
      ...(body === undefined ? {} : { body }),
    });

  it("challenge everyone from a listed range until it is removed", async () => {
    const { id } = await established();
    const from = async (ip: string) =>
      (await api(id, "POST", "/invitations/accept", { body: { code: "ZZZZZZZZ" }, ip })).statusCode;
    expect(await from("203.0.113.7")).not.toBe(428);
    const added = await ops("POST", "", { network: "203.0.113.9/24", note: "Spam", days: 3 });
    expect(added.statusCode).toBe(201);
    const row = added.json<SuspiciousNetwork>();
    expect(row).toMatchObject({ network: "203.0.113.0/24", note: "Spam" });
    expect(await from("203.0.113.7")).toBe(428);
    expect(await from("203.0.112.7")).not.toBe(428);
    const list = await ops("GET");
    expect(list.json()).toEqual({ items: [row], nextCursor: null });
    // Paged by ID.
    await ops("POST", "", { network: "2001:db8:1::/48" });
    const first = (await ops("GET", "?limit=1")).json<{ nextCursor: string }>();
    expect(first.nextCursor).toBe(row.id);
    expect((await ops("GET", `?limit=1&cursor=${first.nextCursor}`)).json()).toMatchObject({
      items: [{ network: "2001:db8:1::/48" }],
      nextCursor: null,
    });

    expect((await ops("DELETE", `/${row.id}`)).statusCode).toBe(200);
    expect(await from("203.0.113.7")).not.toBe(428);
    expect((await ops("DELETE", `/${row.id}`)).statusCode).toBe(404);

    // Audited with the ID; the address is in neither the audit log nor the history.
    const { rows } = await t.query<{ action: string; event: string }>(
      "admin",
      "SELECT action, e::text AS event FROM audit.events e WHERE resource_id = $1 ORDER BY id",
      [row.id],
    );
    expect(rows.map((r) => r.action)).toEqual([
      "suspicious_network.added",
      "suspicious_network.removed",
    ]);
    const history = await t.query<{ change: string }>(
      "admin",
      "SELECT c::text AS change FROM history.record_changes c WHERE table_name = $1",
      ["public.suspicious_networks"],
    );
    expect(history.rows.length).toBeGreaterThan(0);
    expect(JSON.stringify([rows, history.rows])).not.toContain("203.0.113");
  });

  it("refuses what is not a range, is too wide or is already there", async () => {
    for (const network of ["300.1.1.1", "10.0.0.0/7", "::/0", "1.2.3.4/33", "192.0.2.0/24/8"]) {
      expect((await ops("POST", "", { network })).statusCode).toBe(400);
    }
    expect((await ops("POST", "", { network: "192.0.2.0/25" })).statusCode).toBe(201);
    const again = await ops("POST", "", { network: "192.0.2.5/25" });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ detail: "suspicious_network_exists" });
  });

  it("deletes entries that have ended", async () => {
    await t.query("admin", "UPDATE suspicious_networks SET expires_at = now() - interval '1 day'");
    expect((await ops("GET")).json()).toEqual({ items: [], nextCursor: null });
    await ops("POST", "", { network: "192.0.2.0/26" });
    const { rows } = await t.query("admin", "SELECT 1 FROM suspicious_networks");
    expect(rows).toHaveLength(1);
  });
});

describe("clubs per email domain and day", () => {
  // The hosted service refuses DEV_AUTH: real tokens from a test issuer.
  let issuer: FakeIssuer;
  beforeAll(async () => {
    issuer = await startFakeIssuer();
  });
  afterAll(async () => {
    await issuer?.close();
  });
  const hosted = (extra: Record<string, string> = {}) =>
    createTestApp(
      env({
        DEPLOYMENT_MODE: "hosted",
        DEV_AUTH: "false",
        AUTH_ISSUER: issuer.issuer,
        AUTH_AUDIENCE: TEST_AUDIENCE,
        AUTH_JWKS_URL: issuer.jwksUrl,
        ANTI_ABUSE_CHALLENGE: "off",
        CLUB_CREATIONS_PER_DOMAIN_DAY: "2",
        CLUB_CREATIONS_PER_PUBLIC_DOMAIN_DAY: "3",
        ...extra,
      }),
    );
  const create = async (target: TestApp, email: string, body: unknown = newClub()) => {
    const person = await buildPerson(s, { email });
    await t.query("admin", "UPDATE accounts SET idp_subject = $1 WHERE person_id = $1::uuid", [
      person.id,
    ]);
    const { accessToken } = await issuer.issue({ sub: person.id });
    return api(null, "POST", "/clubs", {
      body,
      target,
      headers: { authorization: `Bearer ${accessToken}` },
    });
  };
  const statuses = async (target: TestApp, emails: string[]) => {
    const result: number[] = [];
    for (const email of emails) result.push((await create(target, email)).statusCode);
    return result;
  };

  it("limits a domain with its subdomains, and public providers more generously", async () => {
    const target = await hosted();
    try {
      expect(
        await statuses(target, ["a@spam.example", "b@Mail.spam.example", "c@x.spam.example"]),
      ).toEqual([201, 201, 429]);
      const refused = await create(target, "d@spam.example");
      expect(refused.json()).toMatchObject({ detail: "club_creation_domain_limit" });
      expect(Number(refused.headers["retry-after"])).toBeGreaterThan(3_600);
      expect(await statuses(target, ["a@other.example"])).toEqual([201]);
      expect(
        await statuses(target, ["a1@gmail.com", "a2@gmail.com", "a3@gmail.com", "a4@gmail.com"]),
      ).toEqual([201, 201, 201, 429]);
      expect(target.rawLogs()).not.toContain("spam.example");
    } finally {
      await target.close();
    }
  });

  it("does not count a creation that failed", async () => {
    const target = await hosted();
    try {
      const taken = { ...newClub(), slug: club.slug };
      for (let i = 0; i < 3; i += 1) {
        expect((await create(target, `f${i}@failed.example`, taken)).statusCode).toBe(409);
      }
      expect(await statuses(target, ["g1@failed.example", "g2@failed.example"])).toEqual([
        201, 201,
      ]);
    } finally {
      await target.close();
    }
  });

  it("is off on a self-hosted installation", async () => {
    const target = await hosted({ DEPLOYMENT_MODE: "self_hosted" });
    try {
      expect(await statuses(target, ["a@own.example", "b@own.example", "c@own.example"])).toEqual([
        201, 201, 201,
      ]);
    } finally {
      await target.close();
    }
  });
});
