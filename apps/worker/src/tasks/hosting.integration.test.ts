// SPDX-License-Identifier: AGPL-3.0-only
// The hosting organisation's logo against the local object storage: drawn
// again as WebP with its shape kept, replacing the earlier one, whose image
// goes; an infected or broken file leaves the earlier logo in place.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { loadEnvFiles } from "@laganda/server-kit";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";
import type { VirusScanner } from "@laganda/server-kit/virus-scan";
import { hostingLogoObjectKey, hostingLogoUploadKey, uuidv7 } from "@laganda/shared";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { deleteHostingLogo, processHostingLogo } from "./hosting.ts";

loadEnvFiles();
const config = objectStorageConfig({
  S3_ENDPOINT: process.env.S3_ENDPOINT,
  S3_REGION: process.env.S3_REGION ?? "garage",
  S3_BUCKET_FILES: process.env.S3_BUCKET_FILES ?? "laganda-files",
  S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
  S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
});
if (!config) throw new Error("S3_* must be set (pnpm dev:services)");
const storage = new ObjectStorage(config);

/** EICAR is found; everything else is clean. */
const scanner: VirusScanner = {
  scan: (data) =>
    Promise.resolve(
      data.includes("EICAR")
        ? { result: "infected", signature: "Eicar-Test-Signature" }
        : { result: "clean" },
    ),
};

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
  await t.query("admin", "INSERT INTO public.hosting_organizations (name) VALUES ('Värd')");
});
afterAll(async () => {
  await t?.drop();
});

const run = (logoId: string) => processHostingLogo({ db: t.db, storage, scanner }, logoId);
const row = async () =>
  (
    await t.query<{ logo_id: string | null; upload_status: string | null }>(
      "admin",
      "SELECT logo_id, logo_width, logo_height, upload_id, upload_status FROM public.hosting_organizations",
    )
  ).rows[0];
const exists = async (key: string) =>
  (await storage.getObject(key, { maxBytes: 1_000_000 })) !== null;
const logo = () =>
  sharp({ create: { width: 960, height: 240, channels: 4, background: "#33669980" } })
    .png()
    .toBuffer();

/** An uploaded logo waiting for the worker. */
async function uploaded(data: Buffer): Promise<string> {
  const id = uuidv7();
  await t.query(
    "admin",
    `UPDATE public.hosting_organizations SET upload_id = $1, upload_status = 'processing',
       upload_content_type = 'image/png', upload_size = $2`,
    [id, data.length],
  );
  await storage.putObject(hostingLogoUploadKey(id), data, "image/png");
  return id;
}

describe("the hosting organisation's logo", () => {
  it("is drawn again and shown; a new one replaces it", async () => {
    const first = await uploaded(await logo());
    expect(await run(first)).toBe("ready");
    expect(await row()).toEqual({
      logo_id: first,
      logo_width: 480,
      logo_height: 120,
      upload_id: null,
      upload_status: null,
    });
    const image = await storage.getObject(hostingLogoObjectKey(first), { maxBytes: 1_000_000 });
    expect(await sharp(image!).metadata()).toMatchObject({
      format: "webp",
      width: 480,
      height: 120,
      hasAlpha: true,
    });
    expect(await exists(hostingLogoUploadKey(first))).toBe(false);
    expect(await run(first)).toBe("skipped");

    const second = await uploaded(await logo());
    expect(await run(second)).toBe("ready");
    expect(await row()).toMatchObject({ logo_id: second });
    const { rows } = await t.query(
      "admin",
      "SELECT payload FROM outbox.events WHERE type = 'hosting.logo.deleted'",
    );
    expect(rows).toEqual([{ payload: { logoId: first } }]);
    await deleteHostingLogo(storage, first);
    expect(await exists(hostingLogoObjectKey(first))).toBe(false);
  });

  it.each([
    ["infected", async () => Buffer.concat([await logo(), Buffer.from("EICAR")])],
    ["failed", () => Promise.resolve(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))],
  ] as const)("that is %s leaves the earlier one", async (outcome, data) => {
    const before = await row();
    const id = await uploaded(await data());
    expect(await run(id)).toBe(outcome);
    expect(await row()).toMatchObject({ logo_id: before!.logo_id, upload_status: "failed" });
    expect(await exists(hostingLogoObjectKey(id))).toBe(false);
  });

  it("removed while it was being drawn leaves nothing behind", async () => {
    const id = await uploaded(await logo());
    await t.query(
      "admin",
      `UPDATE public.hosting_organizations SET upload_id = NULL, upload_status = NULL,
         upload_content_type = NULL, upload_size = NULL`,
    );
    expect(await run(id)).toBe("skipped");
  });
});
