// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from "node:crypto";

import { PASSWORD_CHECK_PATH } from "@laganda/shared";
import { expect, it } from "vitest";

import { createTestApp } from "../../testing/test-app.ts";
import { zitadelSignature } from "../../testing/zitadel.ts";
import { startRangeStub } from "./testing.ts";

it("caches range answers in Valkey: the range API is asked once per prefix", async () => {
  const password = `Breached1-${randomBytes(8).toString("hex")}`;
  const stub = await startRangeStub([password], []);
  const t = await createTestApp({
    VALKEY_URL: process.env.VALKEY_URL ?? "redis://127.0.0.1:6379",
    PASSWORD_BREACH_RANGE_URL: stub.url,
    ZITADEL_PASSWORD_CHECK_KEY: "key",
  });
  try {
    const body = JSON.stringify({ request: { newPassword: { password } } });
    for (let i = 0; i < 2; i++) {
      const res = await t.app
        .getHttpAdapter()
        .getInstance()
        .inject({
          method: "POST",
          url: PASSWORD_CHECK_PATH,
          headers: {
            "content-type": "application/json",
            "zitadel-signature": zitadelSignature(body, "key"),
          },
          payload: body,
        });
      expect(res.json()).toMatchObject({ forwardedStatusCode: 400 });
    }
    expect(stub.requests).toHaveLength(1);
  } finally {
    await t.close();
    await stub.close();
  }
});
