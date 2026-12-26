// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { ensureOperatorLogin, grantOperator, oneTimePassword } from "./operator.ts";

describe("first operator", () => {
  it("makes one-time passwords that meet infra/zitadel's policy", () => {
    const password = oneTimePassword();
    expect(password.length).toBeGreaterThanOrEqual(10);
    expect(password).toMatch(/[a-z]/);
    expect(password).toMatch(/[0-9]/);
    expect(oneTimePassword()).not.toBe(password);
  });

  it("creates the Zitadel user once, with a password to change", async () => {
    const created: unknown[] = [];
    let exists = false;
    const fake = ((url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      if (path === "/management/v1/users/_search") {
        return Promise.resolve(Response.json(exists ? { result: [{ id: "u-1" }] } : {}));
      }
      created.push(JSON.parse(init.body as string));
      exists = true;
      return Promise.resolve(Response.json({ userId: "u-1" }));
    }) as typeof fetch;
    const options = {
      baseUrl: "https://auth.example.org",
      token: "t",
      email: "op@example.org",
      fetch: fake,
      password: () => "ca-secret-7x",
    };
    expect(await ensureOperatorLogin(options)).toEqual({
      userId: "u-1",
      initialPassword: "ca-secret-7x",
    });
    expect(await ensureOperatorLogin(options)).toEqual({ userId: "u-1", initialPassword: null });
    expect(created).toEqual([
      expect.objectContaining({
        username: "op@example.org",
        email: { email: "op@example.org", isVerified: true },
        password: { password: "ca-secret-7x", changeRequired: true },
      }),
    ]);
  });

  it("grants the role with an audit event once the person has an account", async () => {
    const statements: string[] = [];
    let account = false;
    let operator = false;
    const query = ((text: string) => {
      statements.push(text.replace(/\s+/g, " ").trim());
      if (text.includes("FROM public.accounts")) {
        return Promise.resolve({ rows: account ? [{ person_id: "p-1" }] : [] });
      }
      if (text.includes("INSERT INTO public.platform_operators")) {
        const rows = operator ? [] : [{ id: "op-1" }];
        operator = true;
        return Promise.resolve({ rows });
      }
      return Promise.resolve({ rows: [] });
    }) as Parameters<typeof grantOperator>[0];

    expect(await grantOperator(query, "u-1")).toBe("no_account");
    account = true;
    expect(await grantOperator(query, "u-1")).toBe("granted");
    expect(statements.some((s) => s.includes("'platform.operator.added'"))).toBe(true);
    expect(await grantOperator(query, "u-1")).toBe("already");
    expect(statements.filter((s) => s.includes("platform_operator_capabilities"))).toHaveLength(1);
    expect(statements.filter((s) => s.includes("audit.events"))).toHaveLength(1);
    expect(statements.filter((s) => s === "COMMIT")).toHaveLength(2);
  });
});
