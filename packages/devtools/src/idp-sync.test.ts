// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import {
  DEMO_PASSWORD,
  DEMO_PASSWORD_HASH,
  idpPersonas,
  idpSyncRefusal,
  parseTestLogins,
  syncPersonas,
  syncTestLogins,
} from "./idp-sync.ts";

describe("idp-sync", () => {
  it("takes the personas who log in themselves", () => {
    const personas = idpPersonas();
    expect(personas.map((p) => p.key)).toContain("anna");
    expect(personas.every((p) => p.email.endsWith(".test"))).toBe(true);
  });

  it("runs only in development against the local issuer", () => {
    const env = (values: Record<string, string>) => new Map(Object.entries(values));
    expect(
      idpSyncRefusal(
        env({ NODE_ENV: "development", AUTH_ISSUER: "https://auth.laganda.localhost" }),
      ),
    ).toBeNull();
    expect(
      idpSyncRefusal(
        env({ NODE_ENV: "production", AUTH_ISSUER: "https://auth.laganda.localhost" }),
      ),
    ).toMatch(/NODE_ENV/);
    expect(
      idpSyncRefusal(env({ NODE_ENV: "development", AUTH_ISSUER: "https://auth.example.org" })),
    ).toMatch(/AUTH_ISSUER/);
    // A test installation made with scripts/install.sh --demo.
    expect(
      idpSyncRefusal(
        env({
          NODE_ENV: "production",
          DEMO_INSTALL: "true",
          AUTH_ISSUER: "https://auth.example.org",
        }),
      ),
    ).toBeNull();
  });

  it("creates missing users, resets the password of existing ones and links the accounts", async () => {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const fake = ((url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      const body = typeof init.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
      calls.push({ method: init.method ?? "GET", path, body });
      if (path === "/management/v1/users/_search") {
        const email = (body as { queries: { emailQuery: { emailAddress: string } }[] }).queries[0]!
          .emailQuery.emailAddress;
        return Promise.resolve(
          Response.json(email === "anna@example.test" ? { result: [{ id: "u-anna" }] } : {}),
        );
      }
      if (path === "/v2/users/human") return Promise.resolve(Response.json({ userId: "u-new" }));
      return Promise.resolve(Response.json({}));
    }) as typeof fetch;
    const updates: unknown[][] = [];
    const result = await syncPersonas({
      baseUrl: "https://auth.laganda.localhost",
      token: "t",
      personas: [
        {
          id: "p-anna",
          key: "anna",
          givenName: "Anna",
          familyName: "L",
          email: "anna@example.test",
        },
        {
          id: "p-erik",
          key: "erik",
          givenName: "Erik",
          familyName: "J",
          email: "erik@example.test",
        },
      ],
      query: ((_text: string, values?: unknown[]) => {
        updates.push(values ?? []);
        return Promise.resolve({ rows: [{ id: "a" }] });
      }) as never,
      fetch: fake,
    });
    expect(result).toEqual({ created: 1, updated: 1, linked: 2 });
    // Hashed: the breached-password check would refuse the public demo password.
    const hashedPassword = { hash: DEMO_PASSWORD_HASH };
    expect(calls.find((c) => c.path === "/v2/users/human/u-anna")?.body).toMatchObject({
      password: { hashedPassword },
    });
    expect(JSON.stringify(calls)).not.toContain(DEMO_PASSWORD);
    expect(calls.find((c) => c.path === "/v2/users/human")?.body).toMatchObject({
      email: { email: "erik@example.test", isVerified: true },
      hashedPassword,
    });
    expect(updates).toEqual([
      ["u-anna", "anna@example.test"],
      ["u-new", "erik@example.test"],
    ]);
  });

  it("never gives the shared password to a test server", () => {
    const env = new Map([
      ["DEMO_INSTALL", "true"],
      ["TEST_SERVER", "true"],
    ]);
    expect(idpSyncRefusal(env)).toContain("own logins");
  });

  it("reads which address logs in as which persona", () => {
    const personas = idpPersonas();
    const parsed = parseTestLogins("anna=a@klubb.se, erik=a+erik@klubb.se,", personas);
    expect(parsed.map((l) => [l.persona.key, l.persona.givenName, l.email])).toEqual([
      ["anna", "Anna", "a@klubb.se"],
      ["erik", "Erik", "a+erik@klubb.se"],
    ]);
    for (const [value, message] of [
      ["elsa=a@klubb.se", /not a persona with a login/],
      ["a@klubb.se", /not a persona with a login/],
      ["anna=klubb.se", /not an email address/],
      ["anna=anna@example.test", /receives email/],
      ["anna=a@klubb.se,erik=A@klubb.se", /twice/],
      ["anna=a@klubb.se,anna=b@klubb.se", /twice/],
    ] as const) {
      expect(() => parseTestLogins(value, personas)).toThrow(message);
    }
  });

  it("creates a tester's login with a one-time password and keeps one that exists", async () => {
    const created: unknown[] = [];
    const fake = ((url: string, init: RequestInit) => {
      const body = init.body as string;
      if (new URL(url).pathname === "/management/v1/users/_search") {
        return Promise.resolve(
          Response.json(body.includes("a@klubb.se") ? { result: [{ id: "u-old" }] } : {}),
        );
      }
      created.push(JSON.parse(body));
      return Promise.resolve(Response.json({ userId: "u-new" }));
    }) as typeof fetch;
    const updates: unknown[][] = [];
    const personas = idpPersonas();
    const logins = parseTestLogins("anna=a@klubb.se,erik=e@klubb.se", personas);
    const options = {
      baseUrl: "https://auth.klubb.se",
      token: "t",
      logins,
      personas,
      fetch: fake,
      password: () => "once",
    };
    const results = await syncTestLogins({
      ...options,
      query: ((text: string, values?: unknown[]) => {
        if (text.includes("RETURNING")) updates.push(values ?? []);
        return Promise.resolve({ rows: [{ id: "a" }] });
      }) as never,
    });
    expect(results.map((r) => r.initialPassword)).toEqual([null, "once"]);
    expect(created).toEqual([
      expect.objectContaining({
        email: { email: "e@klubb.se", isVerified: true },
        password: { password: "once", changeRequired: true },
      }),
    ]);
    expect(updates).toEqual([
      ["u-old", "a@klubb.se", logins[0]!.persona.id],
      ["u-new", "e@klubb.se", logins[1]!.persona.id],
    ]);
    // Without the demo scenario there is nobody to log in as.
    await expect(
      syncTestLogins({ ...options, query: () => Promise.resolve({ rows: [] }) }),
    ).rejects.toThrow(/no account/);
  });
});
