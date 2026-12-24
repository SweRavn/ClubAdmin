// SPDX-License-Identifier: AGPL-3.0-only
// The public pages' jobs (P3.11, ADR 0077) against the local object storage:
// a logo keeps its shape and transparency and loses its metadata, a bad one
// leaves nothing behind, a removed one keeps no files, and the marks of
// deleted things go.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { loadEnvFiles } from "@laganda/server-kit";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";
import type { VirusScanner } from "@laganda/server-kit/virus-scan";
import { pictureUploadKey, PUBLIC_LOGO_SIZES, publicPictureKey, uuidv7 } from "@laganda/shared";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  cleanupPublicPictures,
  deletePublicPictureObjects,
  processPublicPicture,
  publicPagesHandler,
} from "./public-pages.ts";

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
const club = uuidv7();
const deps = () => ({ db: t.db, storage, scanner });

async function admin<T extends Record<string, unknown>>(statement: string, params: unknown[] = []) {
  return (await t.query<T>("admin", statement, params)).rows;
}
const logo = () =>
  sharp({ create: { width: 900, height: 300, channels: 4, background: "#3366aa80" } })
    .withExif({ IFD0: { ImageDescription: "59.3293N 18.0686E" } })
    .png()
    .toBuffer();
async function uploaded(data: Buffer, contentType = "image/png"): Promise<string> {
  const id = uuidv7();
  await admin(
    `INSERT INTO public_pictures (id, club_id, purpose, content_type, size, status)
     VALUES ($1, $2, 'logo', $3, $4, 'processing')`,
    [id, club, contentType, data.length],
  );
  await storage.putObject(pictureUploadKey(id), data, contentType);
  return id;
}
const image = (id: string, size: number) =>
  storage.getObject(publicPictureKey(id, size), { maxBytes: 1_000_000 });
const process_ = (pictureId: string) => processPublicPicture(deps(), { clubId: club, pictureId });
const shown = async () =>
  (await admin<{ id: string | null }>("SELECT logo_picture_id AS id FROM club_public_sites"))[0]!
    .id;

beforeAll(async () => {
  t = await createTestDatabase();
  const person = uuidv7();
  await admin("INSERT INTO people (id, given_name, family_name) VALUES ($1, 'Test', 'Person')", [
    person,
  ]);
  const c = await t.connect("admin");
  try {
    await c.query("BEGIN");
    await c.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Sida IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
      [club, `sida-${club.slice(-8)}`],
    );
    await c.query(
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')",
      [club, person],
    );
    await c.query("COMMIT");
  } finally {
    await c.end();
  }
  await admin("INSERT INTO club_public_sites (club_id) VALUES ($1)", [club]);
});
afterAll(async () => {
  await t?.drop();
});

describe("public_pages:process_picture", () => {
  it("makes the images inside their sizes, shows the logo and replaces the earlier one", async () => {
    const first = await uploaded(await logo());
    expect(await process_(first)).toBe("ready");
    expect(await shown()).toBe(first);
    for (const size of PUBLIC_LOGO_SIZES) {
      const meta = await sharp((await image(first, size))!).metadata();
      expect(meta).toMatchObject({ format: "webp", width: size, hasAlpha: true });
      expect(meta.height).toBe(Math.round(size / 3));
      expect(meta.exif).toBeUndefined();
    }
    expect(await storage.getObject(pictureUploadKey(first), { maxBytes: 1_000_000 })).toBeNull();
    const [row] = await admin("SELECT width, height FROM public_pictures WHERE id = $1", [first]);
    expect(row).toEqual({ width: 512, height: 171 });

    const second = await uploaded(await logo());
    expect(await process_(second)).toBe("ready");
    expect(await process_(second)).toBe("skipped");
    expect(await shown()).toBe(second);
    const events = await admin<{ type: string; payload: { pictureIds?: string[] } }>(
      "SELECT type, payload FROM outbox.events WHERE type LIKE '%public%' ORDER BY id DESC LIMIT 2",
    );
    expect(events.map((e) => e.type)).toEqual([
      "club.public_site.changed",
      "public_pictures.deleted",
    ]);
    expect(events[1]!.payload.pictureIds).toEqual([first]);
    await deletePublicPictureObjects(storage, [first]);
    expect(await image(first, 128)).toBeNull();
  });

  it("an infected, mislabelled or broken file fails, and the earlier logo stays", async () => {
    const before = await shown();
    const png = await logo();
    expect(await process_(await uploaded(Buffer.concat([png, Buffer.from("EICAR")])))).toBe(
      "infected",
    );
    expect(await process_(await uploaded(Buffer.from("<svg onload=alert(1)>")))).toBe("failed");
    expect(await process_(await uploaded(png.subarray(0, 60)))).toBe("failed");
    expect(await shown()).toBe(before);
  });
});

describe("public_pages:cleanup", () => {
  it("abandoned uploads fail after an hour and go after a week", async () => {
    const id = uuidv7();
    await admin(
      `INSERT INTO public_pictures (id, club_id, purpose, content_type, size, created_at)
       VALUES ($1, $2, 'logo', 'image/png', 10, now() - interval '2 hours')`,
      [id, club],
    );
    const status = async () =>
      (await admin("SELECT status FROM public_pictures WHERE id = $1", [id]))[0]?.status;
    expect(await cleanupPublicPictures(t.db, storage)).toBe(1);
    expect(await status()).toBe("failed");
    expect(await cleanupPublicPictures(t.db, storage)).toBe(0);
    await admin("UPDATE public_pictures SET created_at = now() - interval '8 days' WHERE id = $1", [
      id,
    ]);
    await cleanupPublicPictures(t.db, storage);
    expect(await status()).toBeUndefined();
  });
});

describe("the outbox handler", () => {
  it("removes the marks of deleted activities and events only", async () => {
    const [activity, event, kept] = [uuidv7(), uuidv7(), uuidv7()];
    for (const [item, id] of [
      ["results", activity],
      ["events", event],
      ["events", kept],
    ] as const) {
      await admin(
        "INSERT INTO public_marks (club_id, item, source_id, shown) VALUES ($1, $2, $3, true)",
        [club, item, id],
      );
    }
    const handler = publicPagesHandler();
    const handle = (type: "activity.changed" | "event.changed", payload: object) =>
      t.db.withSystem("outbox:dispatch", {}, (tx) =>
        handler.handle({ id: uuidv7(), type, payload } as Parameters<typeof handler.handle>[0], tx),
      );
    await handle("activity.changed", { clubId: club, activityId: activity, change: "deleted" });
    await handle("event.changed", { clubId: club, eventId: event, change: "deleted" });
    await handle("event.changed", { clubId: club, eventId: kept, change: "updated" });
    expect((await admin("SELECT source_id FROM public_marks")).map((r) => r.source_id)).toEqual([
      kept,
    ]);
  });
});
