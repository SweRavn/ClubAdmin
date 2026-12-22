// SPDX-License-Identifier: AGPL-3.0-only
// The jobs of notes at matches (P3.22 part B) against the local object
// storage: a recording is moved to where it can be heard once it is scanned;
// an infected one, one that is no recording and one that never came fail; a
// deleted note leaves no object, however it went; notes go 180 days after
// their match.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { loadEnvFiles } from "@laganda/server-kit";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";
import type { VirusScanner } from "@laganda/server-kit/virus-scan";
import {
  MATCH_NOTE_AUDIO_TYPE,
  matchNoteObjectKey,
  matchNoteUploadKey,
  uuidv7,
} from "@laganda/shared";
import type { JobHelpers } from "graphile-worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { deleteNoteAudioTask, processNoteAudio, purgeMatchNotes } from "./match-notes.ts";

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
const [club, person, group] = [uuidv7(), uuidv7(), uuidv7()];
const [recent, old] = [uuidv7(), uuidv7()];
const deps = () => ({ db: t.db, storage, scanner });
const admin = async <T extends Record<string, unknown>>(statement: string, params: unknown[]) =>
  (await t.query<T>("admin", statement, params)).rows;
const recording = (content = "sound") =>
  Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftypM4A ${content}`)]);

async function note(
  data: Buffer | null,
  options: { activityId?: string; status?: string; createdDaysAgo?: number } = {},
): Promise<string> {
  const id = uuidv7();
  await admin(
    `INSERT INTO match_notes (id, club_id, activity_id, group_id, author_person_id, text,
       occurred_at, audio_status, audio_seconds, audio_size, created_at)
     VALUES ($1, $2, $3, $4, $5, 'x', now(), $6, 5, $7, now() - make_interval(days => $8))`,
    [
      id,
      club,
      options.activityId ?? recent,
      group,
      person,
      options.status ?? "processing",
      data?.length ?? 100,
      options.createdDaysAgo ?? 0,
    ],
  );
  if (data) await storage.putObject(matchNoteUploadKey(id), data, MATCH_NOTE_AUDIO_TYPE);
  return id;
}
const exists = async (key: string) => (await storage.getObject(key, { maxBytes: 10_000 })) !== null;
const statusOf = async (id: string) =>
  (await admin<{ s: string }>("SELECT audio_status AS s FROM match_notes WHERE id = $1", [id]))[0]
    ?.s ?? null;

beforeAll(async () => {
  t = await createTestDatabase();
  await admin(
    "INSERT INTO people (id, given_name, family_name, birth_date) VALUES ($1, 'Not', 'Person', '1990-01-01')",
    [person],
  );
  const c = await t.connect("admin");
  try {
    await c.query("BEGIN");
    await c.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Not IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
      [club, `not-${club.slice(-8)}`],
    );
    await c.query(
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')",
      [club, person],
    );
    await c.query("INSERT INTO club_profiles (club_id, person_id) VALUES ($1, $2)", [club, person]);
    await c.query("INSERT INTO groups (id, club_id, name, kind) VALUES ($1, $2, 'P12', 'team')", [
      group,
      club,
    ]);
    for (const [id, daysAgo] of [
      [recent, 179],
      [old, 181],
    ] as const) {
      await c.query(
        `INSERT INTO activities (id, club_id, kind, title, starts_at, ends_at, created_by_person_id)
         VALUES ($1, $2, 'match', 'Match', now() - make_interval(days => $3, hours => 1),
           now() - make_interval(days => $3), $4)`,
        [id, club, daysAgo, person],
      );
    }
    await c.query("COMMIT");
  } finally {
    await c.end();
  }
});
afterAll(async () => {
  await t?.drop();
});

describe("matches:note_audio", () => {
  it("moves a clean recording to where it is heard", async () => {
    const id = await note(recording());
    expect(await processNoteAudio(deps(), club, id)).toBe("ready");
    expect(await statusOf(id)).toBe("ready");
    expect(await exists(matchNoteUploadKey(id))).toBe(false);
    expect(await exists(matchNoteObjectKey(id))).toBe(true);
    // Run again by the queue: nothing.
    expect(await processNoteAudio(deps(), club, id)).toBe("gone");
    await deleteNoteAudioTask(storage)({ clubId: club, noteId: id }, {} as JobHelpers);
    expect(await exists(matchNoteObjectKey(id))).toBe(false);
  });

  it("refuses an infected one, another kind of file and one that is missing", async () => {
    const infected = await note(recording("EICAR"));
    expect(await processNoteAudio(deps(), club, infected)).toBe("infected");
    const text = await note(Buffer.from("just some text, no sound"));
    expect(await processNoteAudio(deps(), club, text)).toBe("failed");
    const missing = await note(null);
    expect(await processNoteAudio(deps(), club, missing)).toBe("failed");
    for (const id of [infected, text, missing]) {
      expect(await statusOf(id)).toBe("failed");
      expect(await exists(matchNoteObjectKey(id))).toBe(false);
      expect(await exists(matchNoteUploadKey(id))).toBe(false);
    }
  });
});

describe("matches:notes_retention", () => {
  it("deletes notes 180 days after the match, and their recordings", async () => {
    const gone = await note(null, { activityId: old, status: "ready" });
    const kept = await note(null, { status: "ready" });
    const never = await note(null, { status: "uploading", createdDaysAgo: 15 });
    const waiting = await note(null, { status: "uploading", createdDaysAgo: 13 });
    expect(await purgeMatchNotes(t.db)).toEqual({ notes: 1, uploads: 1 });
    expect(await statusOf(gone)).toBeNull();
    expect(await statusOf(kept)).toBe("ready");
    expect(await statusOf(never)).toBe("failed");
    expect(await statusOf(waiting)).toBe("uploading");
    const queued = await admin(
      "SELECT 1 FROM outbox.events WHERE type = 'match.note.deleted' AND payload->>'noteId' = $1",
      [gone],
    );
    expect(queued).toHaveLength(1);
  });
});
