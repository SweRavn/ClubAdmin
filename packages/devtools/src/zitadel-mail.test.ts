// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { type Api, configureMail } from "./zitadel.ts";

const settings = new Map([
  ["SMTP_HOST_INTERNAL", "smtp.example.org"],
  ["SMTP_PORT_INTERNAL", "465"],
  ["SMTP_USER", "mail-user"],
  ["SMTP_PASSWORD", "mail-password"],
  ["MAIL_FROM_ADDRESS", "noreply@example.org"],
  ["PRODUCT_NAME", "Klubben"],
]);
const wanted = {
  senderAddress: "noreply@example.org",
  senderName: "Klubben",
  tls: true,
  host: "smtp.example.org:465",
  user: "mail-user",
};

async function run(variables: ReadonlyMap<string, string>, configs: object[]) {
  const writes: [string, string, unknown][] = [];
  const changes: string[] = [];
  const api = ((method: string, path: string, body?: unknown) => {
    if (path.endsWith("/_search")) return Promise.resolve({ result: configs });
    writes.push([method, path, body]);
    return Promise.resolve({ id: "new" });
  }) as Api;
  await configureMail(api, variables, (message) => changes.push(message));
  return { writes, changes };
}

describe("Zitadel's mail server", () => {
  it("replaces the configuration with the example sender", async () => {
    const { writes, changes } = await run(settings, [
      {
        id: "1",
        senderAddress: "noreply@laganda.test",
        senderName: "Klubben",
        tls: true,
        host: "smtp.example.org:465",
        state: "SMTP_CONFIG_ACTIVE",
      },
    ]);
    expect(writes.map(([method, path]) => `${method} ${path}`)).toEqual([
      "POST /admin/v1/smtp",
      "POST /admin/v1/smtp/new/_activate",
      "DELETE /admin/v1/smtp/1",
    ]);
    expect(writes[0]?.[2]).toMatchObject({ ...wanted, password: "mail-password" });
    expect(JSON.stringify(writes[0]?.[2]).match(/mail-password/g)).toHaveLength(1);
    expect(changes).toHaveLength(1);
  });

  it("writes nothing when it is right, and a new one for a new password", async () => {
    const first = await run(settings, []);
    const created = first.writes[0]?.[2] as Record<string, unknown>;
    delete created.password;
    const existing = [{ id: "1", ...created, state: "SMTP_CONFIG_ACTIVE" }];
    expect((await run(settings, existing)).writes).toEqual([]);
    const other = new Map([...settings, ["SMTP_PASSWORD", "another"]]);
    expect((await run(other, existing)).writes).toHaveLength(3);
  });

  it("activates one that an interrupted run created", async () => {
    const created = (await run(settings, [])).writes[0]?.[2] as Record<string, unknown>;
    const { writes } = await run(settings, [
      { id: "2", ...created, state: "SMTP_CONFIG_INACTIVE" },
    ]);
    expect(writes).toEqual([["POST", "/admin/v1/smtp/2/_activate", {}]]);
  });

  it("changes nothing without a mail server (development)", async () => {
    const { writes } = await run(new Map([["MAIL_FROM_ADDRESS", "a@example.org"]]), []);
    expect(writes).toEqual([]);
  });
});
