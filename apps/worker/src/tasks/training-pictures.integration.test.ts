// SPDX-License-Identifier: AGPL-3.0-only
// The training library's picture jobs (P3.13) against the local object
// storage: a drawing keeps its shape, an infected or broken upload fails and
// leaves nothing behind, and a picture that no exercise has is deleted after
// a day with its images.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { loadEnvFiles } from "@laganda/server-kit";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";
import type { VirusScanner } from "@laganda/server-kit/virus-scan";
import {
  sharedTrainingPictureObjectKey,
  trainingPictureObjectKey,
  trainingPictureUploadKey,
  uuidv7,
} from "@laganda/shared";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  cleanupTrainingPictures,
  copyTrainingPictures,
  deleteTrainingPictureObjects,
  processTrainingPicture,
} from "./training-pictures.ts";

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
const clubId = uuidv7();
const process_ = (pictureId: string) =>
  processTrainingPicture({ db: t.db, storage, scanner }, { clubId, pictureId });

async function admin<T extends Record<string, unknown>>(statement: string, params: unknown[] = []) {
  return (await t.query<T>("admin", statement, params)).rows;
}
const drawing = () =>
  sharp({ create: { width: 1000, height: 400, channels: 3, background: "#3366aa" } })
    .png()
    .toBuffer();

/** An uploaded picture waiting for the worker. */
async function uploaded(data: Buffer): Promise<string> {
  const id = uuidv7();
  await admin(
    `INSERT INTO training_pictures (id, club_id, content_type, size, status)
     VALUES ($1, $2, 'image/png', $3, 'processing')`,
    [id, clubId, data.length],
  );
  await storage.putObject(trainingPictureUploadKey(id), data, "image/png");
  return id;
}
const exists = async (key: string) =>
  (await storage.getObject(key, { maxBytes: 1_000_000 })) !== null;
const rowOf = async (id: string) =>
  (await admin("SELECT status, width, height FROM training_pictures WHERE id = $1", [id]))[0];

beforeAll(async () => {
  t = await createTestDatabase();
  const person = uuidv7();
  const c = await t.connect("admin");
  try {
    await c.query("BEGIN");
    await c.query(
      "INSERT INTO people (id, given_name, family_name, birth_date) VALUES ($1, 'Rita', 'Person', '1990-01-01')",
      [person],
    );
    await c.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Bank IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
      [clubId, `bank-${clubId.slice(-8)}`],
    );
    await c.query(
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')",
      [clubId, person],
    );
    await c.query("COMMIT");
  } finally {
    await c.end();
  }
});
afterAll(async () => {
  await t?.drop();
});

describe("training pictures", () => {
  it("get their images with their shape kept, and the upload is deleted", async () => {
    const id = await uploaded(await drawing());
    expect(await process_(id)).toBe("ready");
    expect(await rowOf(id)).toEqual({ status: "ready", width: 1000, height: 400 });
    const small = await storage.getObject(trainingPictureObjectKey(id, "small"), {
      maxBytes: 1_000_000,
    });
    expect(await sharp(small!).metadata()).toMatchObject({
      format: "webp",
      width: 480,
      height: 192,
    });
    expect(await exists(trainingPictureUploadKey(id))).toBe(false);
    // Again: nothing waits.
    expect(await process_(id)).toBe("skipped");
  });

  it.each([
    ["infected", async () => Buffer.concat([await drawing(), Buffer.from("EICAR")])],
    ["failed", async () => (await drawing()).subarray(0, 60)],
    ["failed", () => Promise.resolve(Buffer.from("%PDF-1.7 not a picture"))],
  ] as const)("that are %s leave nothing behind", async (outcome, data) => {
    const id = await uploaded(await data());
    expect(await process_(id)).toBe(outcome);
    expect(await rowOf(id)).toMatchObject({ status: "failed" });
    expect(await exists(trainingPictureUploadKey(id))).toBe(false);
    expect(await exists(trainingPictureObjectKey(id, "large"))).toBe(false);
  });

  it("are deleted a day after nothing has them", async () => {
    const [kept, unused, fresh] = [
      await uploaded(await drawing()),
      await uploaded(await drawing()),
      await uploaded(await drawing()),
    ];
    await process_(unused);
    const [item, version] = [uuidv7(), uuidv7()];
    await admin(
      `WITH i AS (INSERT INTO training_items (id, club_id, kind, current_version_id, title, language)
         VALUES ($2, $1, 'exercise', $3, 'Kull', 'sv')),
       v AS (INSERT INTO training_item_versions (id, club_id, item_id, number, content)
         VALUES ($3, $1, $2, 1, '{}'))
       INSERT INTO training_version_pictures (club_id, version_id, picture_id, sort_order)
       VALUES ($1, $3, $4, 0)`,
      [clubId, item, version, kept],
    );
    await admin(
      "UPDATE training_pictures SET unused_since = now() - interval '25 hours' WHERE id = ANY ($1)",
      [[kept, unused]],
    );
    expect(await cleanupTrainingPictures(t.db)).toBe(1);
    expect(await rowOf(unused)).toBeUndefined();
    expect(await rowOf(kept)).toBeDefined();
    expect(await rowOf(fresh)).toBeDefined();
    const events = await admin<{ payload: { pictureIds: string[] } }>(
      "SELECT payload FROM outbox.events WHERE type = 'training.pictures.deleted'",
    );
    expect(events.map((e) => e.payload.pictureIds)).toEqual([[unused]]);
    await deleteTrainingPictureObjects(storage, [unused]);
    expect(await exists(trainingPictureObjectKey(unused, "large"))).toBe(false);
  });

  it("are copied to a shared snapshot and from it to another club's copy", async () => {
    const source = await uploaded(await drawing());
    const [item, version, shared, copy] = [uuidv7(), uuidv7(), uuidv7(), uuidv7()];
    const snapshot = await t.connect("admin");
    try {
      await snapshot.query("BEGIN");
      await snapshot.query(
        `INSERT INTO shared_training_items (id, publisher_club_id, publisher_name, kind, reach,
           current_version_id, licence, title, language)
         VALUES ($1, $2, 'Bank IF', 'exercise', 'clubs', $3, 'cc-by-4.0', 'Kull', 'sv')`,
        [item, clubId, version],
      );
      await snapshot.query(
        `INSERT INTO shared_training_versions (id, item_id, number, licence, content, checksum)
         VALUES ($2, $1, 1, 'cc-by-4.0', '{}', repeat('a', 64))`,
        [item, version],
      );
      await snapshot.query(
        `INSERT INTO shared_training_pictures (id, version_id, sort_order, alt, width, height)
         VALUES ($1, $2, 0, 'En triangel', 1000, 400)`,
        [shared, version],
      );
      await snapshot.query("COMMIT");
    } finally {
      await snapshot.end();
    }
    await admin(
      `INSERT INTO training_pictures (id, club_id, content_type, size, status)
       VALUES ($1, $2, 'image/webp', 1, 'processing')`,
      [copy, clubId],
    );
    const statusOf = async () =>
      (await admin("SELECT status FROM shared_training_pictures WHERE id = $1", [shared]))[0];
    const deps = { db: t.db, storage };
    const toShared = { clubId, to: "shared" as const, pictures: [{ from: source, id: shared }] };
    const toClub = { clubId, to: "club" as const, pictures: [{ from: shared, id: copy }] };
    // The source has no images yet: the job fails, and is tried again later.
    await expect(copyTrainingPictures(deps, toShared)).rejects.toThrow(/not stored yet/);
    expect(await statusOf()).toEqual({ status: "processing" });
    await process_(source);
    await copyTrainingPictures(deps, toShared);
    expect(await statusOf()).toEqual({ status: "ready" });
    await copyTrainingPictures(deps, toClub);
    expect(await rowOf(copy)).toEqual({ status: "ready", width: 1000, height: 400 });
    // Each has its own: the club's original can go.
    await deleteTrainingPictureObjects(storage, [source]);
    expect(await exists(sharedTrainingPictureObjectKey(shared, "small"))).toBe(true);
    expect(await exists(trainingPictureObjectKey(copy, "large"))).toBe(true);
  });
});
