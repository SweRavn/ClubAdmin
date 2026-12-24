// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { loadUpdatesConfig } from "./config.ts";

const env = {
  DATABASE_UPDATES_URL: "postgresql://laganda_updates:x@postgres/laganda",
  S3_ENDPOINT: "http://garage:3900",
  S3_REGION: "garage",
  UPDATES_S3_ACCESS_KEY_ID: "GK1",
  UPDATES_S3_SECRET_ACCESS_KEY: "secret",
};

describe("loadUpdatesConfig", () => {
  it("reads its own settings only", () => {
    expect(loadUpdatesConfig(env)).toMatchObject({
      port: 4100,
      storage: { bucket: "app-updates", accessKeyId: "GK1" },
    });
  });

  it("does not fall back to the application's credentials", () => {
    const { UPDATES_S3_ACCESS_KEY_ID: _, ...rest } = env;
    expect(() => loadUpdatesConfig({ ...rest, S3_ACCESS_KEY_ID: "GK2" })).toThrow(
      /UPDATES_S3_ACCESS_KEY_ID/,
    );
  });
});
