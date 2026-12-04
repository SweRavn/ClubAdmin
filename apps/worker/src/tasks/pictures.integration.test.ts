// SPDX-License-Identifier: AGPL-3.0-only
// Profile pictures' jobs (P3.3, ADR 0061) against the local object storage:
// an upload becomes three WebP images and the person's picture (replacing
// the earlier one); an infected upload, one whose bytes are not its type and
// one that does not decode fail and leave nothing behind; a picture removed
// while processing keeps no images; deleted pictures' images are removed.

import { createTestDatabase, type TestDatabase } from "@clubadmin/db/testing";
import { loadEnvFiles } from "@clubadmin/server-kit";
import { ObjectStorage, objectStorageConfig } from "@clubadmin/server-kit/object-storage";
import type { VirusScanner } from "@clubadmin/server-kit/virus-scan";
import { pictureObjectKey, pictureUploadKey, uuidv7 } from "@clubadmin/shared";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { cleanupPictures, deletePictureObjects, processPicture } from "./pictures.ts";

loadEnvFiles();
const config = objectStorageConfig({
  S3_ENDPOINT: process.env.S3_ENDPOINT,
  S3_REGION: process.env.S3_REGION ?? "garage",
  S3_BUCKET_FILES: process.env.S3_BUCKET_FILES ?? "clubadmin-files",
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
const person = uuidv7();
const deps = () => ({ db: t.db, storage, scanner });

async function admin<T extends Record<string, unknown>>(statement: string, params: unknown[] = []) {
  return (await t.query<T>("admin", statement, params)).rows;
}

async function jpeg(): Promise<Buffer> {
  return sharp({ create: { width: 300, height: 200, channels: 3, background: "#3366aa" } })
    .jpeg()
    .withExif({ IFD0: { Make: "TestCam" } })
    .toBuffer();
}

/** An uploaded picture waiting for the worker. */
async function uploaded(
  data: Buffer,
  options: { clubId?: string; contentType?: string } = {},
): Promise<string> {
  const id = uuidv7();
  await admin(
    `INSERT INTO person_pictures (id, person_id, club_id, content_type, size, status, uploaded_by_person_id)
     VALUES ($1, $2, $3, $4, $5, 'processing', $2)`,
    [id, person, options.clubId ?? null, options.contentType ?? "image/jpeg", data.length],
  );
  await storage.putObject(pictureUploadKey(id), data, options.contentType ?? "image/jpeg");
  return id;
}

const exists = async (key: string) =>
  (await storage.getObject(key, { maxBytes: 1_000_000 })) !== null;
const statusOf = async (id: string) =>
  (await admin<{ status: string }>("SELECT status FROM person_pictures WHERE id = $1", [id]))[0]
    ?.status ?? null;

beforeAll(async () => {
  t = await createTestDatabase();
  await admin(
    "INSERT INTO people (id, given_name, family_name, birth_date) VALUES ($1, 'Bild', 'Person', '1990-01-01')",
    [person],
  );
  const c = await t.connect("admin");
  try {
    await c.query("BEGIN");
    await c.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Bild IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
      [club, `bild-${club.slice(-8)}`],
    );
    await c.query(
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')",
      [club, person],
    );
    await c.query("INSERT INTO club_profiles (club_id, person_id) VALUES ($1, $2)", [club, person]);
    await c.query("COMMIT");
  } finally {
    await c.end();
  }
});
afterAll(async () => {
  await t?.drop();
});

describe("pictures:process", () => {
  it("makes the images, shows the picture and replaces the earlier one", async () => {
    const first = await uploaded(await jpeg());
    expect(await processPicture(deps(), first)).toBe("ready");
    expect(await statusOf(first)).toBe("ready");
    expect(await exists(pictureUploadKey(first))).toBe(false);
    for (const size of ["small", "medium", "large"] as const) {
      const image = await storage.getObject(pictureObjectKey(first, size), { maxBytes: 1_000_000 });
      expect(image).not.toBeNull();
      const meta = await sharp(image!).metadata();
      expect(meta.format).toBe("webp");
      expect(meta.width).toBe(meta.height);
      expect(meta.exif).toBeUndefined();
    }
    const [shown] = await admin<{ picture_id: string }>(
      "SELECT picture_id FROM people WHERE id = $1",
      [person],
    );
    expect(shown!.picture_id).toBe(first);

    const second = await uploaded(await jpeg());
    expect(await processPicture(deps(), second)).toBe("ready");
    expect(await statusOf(first)).toBeNull();
    const [now] = await admin<{ picture_id: string }>(
      "SELECT picture_id FROM people WHERE id = $1",
      [person],
    );
    expect(now!.picture_id).toBe(second);
    const events = await admin<{ type: string; payload: { pictureIds: string[] } }>(
      "SELECT type, payload FROM outbox.events WHERE type = 'person.pictures.deleted'",
    );
    expect(events.some((e) => e.payload.pictureIds.includes(first))).toBe(true);
    await deletePictureObjects(storage, [first]);
    expect(await exists(pictureObjectKey(first, "large"))).toBe(false);
    expect(await exists(pictureObjectKey(second, "large"))).toBe(true);
  });

  it("sets the club's own picture in the club only", async () => {
    const before = await admin<{ picture_id: string }>(
      "SELECT picture_id FROM people WHERE id = $1",
      [person],
    );
    const id = await uploaded(await jpeg(), { clubId: club });
    expect(await processPicture(deps(), id)).toBe("ready");
    const [profile] = await admin<{ picture_id: string }>(
      "SELECT picture_id FROM club_profiles WHERE club_id = $1 AND person_id = $2",
      [club, person],
    );
    expect(profile!.picture_id).toBe(id);
    const after = await admin<{ picture_id: string }>(
      "SELECT picture_id FROM people WHERE id = $1",
      [person],
    );
    expect(after[0]!.picture_id).toBe(before[0]!.picture_id);
    const changed = await admin("SELECT 1 FROM outbox.events WHERE type = 'club.pictures.changed'");
    expect(changed.length).toBeGreaterThan(0);
  });

  it("fails infected, mistyped and undecodable uploads and keeps nothing", async () => {
    const eicar = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from("EICAR-TEST")]);
    const png = Buffer.from("not a png at all");
    const broken = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 9)]);
    for (const [data, contentType, outcome] of [
      [eicar, "image/jpeg", "infected"],
      [png, "image/png", "failed"],
      [broken, "image/jpeg", "failed"],
    ] as const) {
      const id = await uploaded(data, { contentType });
      expect(await processPicture(deps(), id)).toBe(outcome);
      expect(await statusOf(id)).toBe("failed");
      expect(await exists(pictureUploadKey(id))).toBe(false);
      expect(await exists(pictureObjectKey(id, "small"))).toBe(false);
    }
  });

  it("keeps no images of a picture removed while it was processed", async () => {
    const id = await uploaded(await jpeg());
    await admin("UPDATE person_pictures SET status = 'uploading' WHERE id = $1", [id]);
    expect(await processPicture(deps(), id)).toBe("skipped");
    await admin("DELETE FROM person_pictures WHERE id = $1", [id]);
    await deletePictureObjects(storage, [id]);
    expect(await exists(pictureUploadKey(id))).toBe(false);
  });
});

describe("pictures:cleanup", () => {
  it("fails abandoned uploads and deletes old failed ones", async () => {
    const abandoned = uuidv7();
    const old = uuidv7();
    await admin(
      `INSERT INTO person_pictures (id, person_id, content_type, size, status, uploaded_by_person_id, created_at)
       VALUES ($1, $3, 'image/jpeg', 10, 'uploading', $3, now() - interval '2 hours'),
              ($2, $3, 'image/jpeg', 10, 'failed', $3, now() - interval '8 days')`,
      [abandoned, old, person],
    );
    expect(await cleanupPictures(t.db, storage)).toBeGreaterThanOrEqual(2);
    expect(await statusOf(abandoned)).toBe("failed");
    expect(await statusOf(old)).toBeNull();
  });
});
