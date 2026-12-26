// SPDX-License-Identifier: AGPL-3.0-only
// "Download my data", account deletion and ward erasure (P1.8b), through the
// services and the jobs against the database and the local object storage.

import { createDatabase, type Database, sql } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { loadEnvFiles } from "@laganda/server-kit";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";
import { unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { isDomainError } from "../../platform/domain/domain-error.ts";
import { actor, buildClub, buildFamily, buildPerson } from "../../testing/builders.ts";
import { auditActionsOf } from "../../testing/core.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import {
  AuthorizationCache,
  AuthorizationService,
  PersonPresenter,
  PersonVisibility,
} from "../authorization/index.ts";
import { type DataExportJobDeps, runDataExport } from "./data-export.job.ts";
import { type ErasureJobDeps, runDueErasures } from "./erasure.job.ts";
import type { OutstandingObligationsProvider } from "./outstanding-obligations.ts";

loadEnvFiles();
const storageConfig = objectStorageConfig({
  S3_ENDPOINT: process.env.S3_ENDPOINT,
  S3_REGION: process.env.S3_REGION ?? "garage",
  S3_BUCKET_FILES: process.env.S3_BUCKET_FILES ?? "laganda-files",
  S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
  S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
});
if (!storageConfig) throw new Error("S3_* must be set (pnpm dev:services)");
const storage = new ObjectStorage(storageConfig);

let t: TestDatabase;
let s: CoreServices;
let retention: Database;
let exportDeps: DataExportJobDeps;
let erasureDeps: ErasureJobDeps;
const owing = new Set<string>();
const obligations: OutstandingObligationsProvider[] = [
  {
    forPerson: (_tx, _clubId, personId) =>
      Promise.resolve(owing.has(personId) ? { count: 2, contactRole: "treasurer" } : null),
  },
];
const revoked: string[] = [];
const deletedUsers: string[] = [];
const denied: string[] = [];

beforeAll(async () => {
  t = await createTestDatabase();
  retention = createDatabase({ url: t.url("retention"), max: 1 });
  s = createCoreServices(t.db, { obligations, storage });
  const cache = new AuthorizationCache(undefined);
  exportDeps = {
    db: t.db,
    retentionDb: retention,
    storage,
    people: s.people,
    events: s.events,
    dietary: s.dietary,
    payouts: s.payouts,
    support: s.support,
    privacyCases: s.privacyCases,
    presenter: new PersonPresenter(new PersonVisibility(t.db, cache)),
    authorization: new AuthorizationService(t.db, cache),
  };
  erasureDeps = {
    db: t.db,
    retentionDb: retention,
    storage,
    leaving: s.leaving,
    guardianships: s.guardianships,
    obligations,
    sessions: {
      revokeAllOf: (personId) => {
        revoked.push(personId);
        return Promise.resolve(1);
      },
      denyLogin: (subject) => {
        denied.push(subject);
        return Promise.resolve();
      },
    },
    zitadelUsers: {
      delete: (userId) => {
        deletedUsers.push(userId);
        return Promise.resolve();
      },
    },
  };
});
afterAll(async () => {
  await retention?.close();
  await t?.drop();
});

const isError = (code: string) => (e: unknown) => isDomainError(e, code as never);

async function readZip(key: string): Promise<Record<string, string>> {
  const file = await storage.getObject(key, { maxBytes: 20 * 1024 * 1024 });
  const entries = unzipSync(new Uint8Array(file!));
  return Object.fromEntries(
    Object.entries(entries).map(([name, data]) => [name, new TextDecoder().decode(data)]),
  );
}

/** Moves a scheduled erasure's date to the past, as if the grace period had run out. */
async function graceOver(personId: string) {
  await t.query(
    "admin",
    "UPDATE erasure_requests SET scheduled_for = now() - interval '1 minute' WHERE person_id = $1 AND status = 'scheduled'",
    [personId],
  );
}

describe("download my data", () => {
  it("writes a ZIP for a parent and for the child, readable only by the requester", async () => {
    const club = await buildClub(s);
    const family = await buildFamily(s, { club });
    await s.memberships.addMember(club.ctx, family.guardian.id);
    const parent = actor(family.guardian.id);
    await s.consents.give(
      actor(family.guardian.id, club.id),
      "guardian",
      family.child.id,
      "photo_publication",
      { textVersion: "default:1" },
    );

    // An exemption from a fee (P3.7): in the file, never its reason.
    const { rows: plans } = await t.query<{ id: string }>(
      "admin",
      `INSERT INTO fee_plans (club_id, name, kind, membership_types, period_kind, amount_minor,
         currency, vat_code, due_days)
       VALUES ($1, 'Medlemsavgift', 'membership', '{active}', 'calendar_year', 30000, 'SEK',
         'se.exempt', 30) RETURNING id`,
      [club.id],
    );
    await t.query(
      "admin",
      "INSERT INTO fee_exemptions (club_id, person_id, plan_id, reason) VALUES ($1, $2, $3, $4)",
      [club.id, family.child.id, plans[0]!.id, "Ekonomiskt stöd från socialtjänsten"],
    );

    // A payout account (P3.9): in full only in one's own file.
    const account = { kind: "bankgiro" as const, holder: "Elsa Testsson" };
    await s.payouts.putAccount(actor(family.guardian.id, club.id), {
      ...account,
      number: "5805-6201",
    });
    await s.payouts.putAccount(actor(family.child.id, club.id), {
      ...account,
      number: "5050-1055",
    });

    const own = await s.dataExports.request(parent, family.guardian.id, "sv");
    const child = await s.dataExports.request(parent, family.child.id, "sv");
    expect(own.status).toBe("queued");
    // The insert queued the job.
    const { rows: jobs } = await t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM graphile_worker.jobs WHERE task_identifier = 'privacy:export'",
    );
    expect(jobs[0]!.n).toBeGreaterThanOrEqual(2);

    expect(await runDataExport(exportDeps, own.id)).toBe("ready");
    expect(await runDataExport(exportDeps, child.id)).toBe("ready");
    // Run again: nothing to do.
    expect(await runDataExport(exportDeps, own.id)).toBeNull();

    const [listed] = await s.dataExports.list(parent, { after: null, limit: 10 });
    expect(listed!.status).toBe("ready");
    expect(listed!.objectKey).toMatch(/^data-exports\/[0-9a-f-]+\.zip$/);

    const files = await readZip(listed!.objectKey!);
    expect(Object.keys(files).sort()).toEqual(["data.json", "index.html"]);
    const data = JSON.parse(files["data.json"]!) as {
      schemaVersion: number;
      subjectPersonId: string;
      parts: { controller: string; clubName?: string; sections: Record<string, unknown[]> }[];
      people: Record<string, { name: string }>;
    };
    expect(data.schemaVersion).toBe(1);
    expect(data.subjectPersonId).toBe(family.child.id);
    const clubPart = data.parts.find((p) => p.controller === "club")!;
    expect(clubPart.clubName).toBe(club.name);
    expect(clubPart.sections.consents).toHaveLength(1);
    expect(clubPart.sections.memberships).toHaveLength(1);
    expect(clubPart.sections.feeExemptions).toHaveLength(1);
    expect(clubPart.sections.payoutAccount).toMatchObject([
      { kind: "bankgiro", lastDigits: "1055" },
    ]);
    expect(files["data.json"]).not.toMatch(/50501055|5050-1055|Testsson/);
    const ownFiles = await readZip(`data-exports/${own.id}.zip`);
    expect(ownFiles["data.json"]).toMatch(/"number": ?"5805-?6201"/);
    expect(ownFiles["data.json"]).toContain("Elsa Testsson");
    expect(files["data.json"]).not.toContain("socialtjänsten");
    expect(files["index.html"]).not.toContain("socialtjänsten");
    // The parent who gave the consent is named; IDs elsewhere.
    expect(data.people[family.guardian.id]?.name).toContain(family.guardian.givenName);
    expect(files["index.html"]).toContain("<!doctype html>");
    expect(files["index.html"]).not.toMatch(/<script|https?:\/\//);

    // Only the requester downloads, with a link.
    const link = await s.dataExports.download(parent, own.id);
    expect(link.url).toContain("X-Amz-Signature");
    await expect(s.dataExports.download(actor(family.coGuardian.id), own.id)).rejects.toSatisfy(
      isError("not_found"),
    );
    expect(await auditActionsOf(t, own.id)).toEqual([
      "privacy.export.requested",
      "privacy.export.downloaded",
    ]);

    // After seven days the file is gone.
    await t.query("admin", "UPDATE data_exports SET expires_at = now() WHERE id = $1", [own.id]);
    await expect(s.dataExports.download(parent, own.id)).rejects.toSatisfy(
      isError("export_expired"),
    );
  });

  it("has the later modules' sections and the files the person gave, never the club's notes (#41)", async () => {
    const club = await buildClub(s);
    const vera = await buildPerson(s, { givenName: "Vera" });
    const other = await buildPerson(s);
    for (const id of [vera.id, other.id]) await s.memberships.addMember(club.ctx, id);
    const group = await s.groups.createGroup(club.ctx, { name: "P2014", kind: "team" });
    await s.memberships.addToGroup(club.ctx, group.id, vera.id);
    const match = await s.activities.createActivity(club.ctx, group.id, {
      kind: "match",
      title: "Bortamatch",
      startsAt: "2030-05-02T10:00:00Z",
      endsAt: "2030-05-02T11:30:00Z",
    });
    const manager = club.manager.id;

    // Global rows: clothing sizes and the common picture (ready, stored).
    await t.query(
      "admin",
      "INSERT INTO person_clothing_sizes (person_id, top, bottom, shoe, confirmed_at) VALUES ($1, 'M', 'L', '40', now())",
      [vera.id],
    );
    const { rows: pics } = await t.query<{ id: string }>(
      "admin",
      `INSERT INTO person_pictures (person_id, club_id, status, content_type, size, uploaded_by_person_id)
       VALUES ($1, NULL, 'ready', 'image/webp', 4, $1), ($1, $2, 'processing', 'image/jpeg', 4, $1)
       RETURNING id`,
      [vera.id, club.id],
    );
    const [common, clubPicture] = [pics[0]!.id, pics[1]!.id];
    await t.query("admin", "UPDATE people SET picture_id = $1 WHERE id = $2", [common, vera.id]);
    const pictureBytes = Buffer.from("RIFFwebp-vera");
    await storage.putObject(`pictures/${common}/512.webp`, pictureBytes, "image/webp");
    const documentBytes = Buffer.from("%PDF-1.7 Veras protokoll");

    const ids = await t.db.withTenant(club.ctx, async (tx) => {
      const one = async <T>(query: ReturnType<typeof sql>) =>
        (await tx.execute<T & Record<string, unknown>>(query)).rows[0]!;
      await tx.execute(sql`
        UPDATE group_memberships SET jersey_number = 7, profile_fields = '{"own_x": true}'
        WHERE club_id = ${club.id} AND person_id = ${vera.id}`);
      // A badge the club gave Vera (P3.23 part C).
      await tx.execute(sql`
        WITH b AS (INSERT INTO badges (club_id, name) VALUES (${club.id}, 'Knopar') RETURNING id)
        INSERT INTO badge_awards (club_id, badge_id, person_id, awarded_on)
        SELECT ${club.id}, id, ${vera.id}, '2026-05-01' FROM b`);
      // The public page (P3.11 part B): what Vera wrote, a post about her with
      // a picture of her, and one that is neither.
      await tx.execute(sql`
        WITH p AS (INSERT INTO public_posts (id, club_id, kind, title, body, author_person_id)
              SELECT uuidv7(), ${club.id}, 'news', title, 'Text', who
              FROM (VALUES ('Av Vera', ${vera.id}::uuid), ('Om Vera', ${manager}), ('Annat', ${manager})) x(title, who)
              RETURNING id, title),
        m AS (INSERT INTO public_post_mentions (club_id, post_id, token, person_id)
              SELECT ${club.id}, id, ${vera.id}, ${vera.id} FROM p WHERE title = 'Om Vera'),
        k AS (INSERT INTO public_pictures (id, club_id, purpose, post_id, content_type, size,
                recognisable, alt)
              SELECT uuidv7(), ${club.id}, 'post', id, 'image/png', 1, 'picked', 'Vera skjuter' FROM p
              WHERE title = 'Om Vera' RETURNING id)
        INSERT INTO public_picture_people (club_id, picture_id, person_id)
        SELECT ${club.id}, id, ${vera.id} FROM k`);
      // Facility booking (P3.15): what Vera rents, and what the manager does.
      await tx.execute(sql`
        WITH l AS (INSERT INTO locations (club_id, name) VALUES (${club.id}, 'Hallen') RETURNING id),
        p AS (INSERT INTO booking_places (club_id, location_id, unit_count)
              SELECT ${club.id}, id, 1 FROM l RETURNING id),
        s AS (INSERT INTO booking_spaces (club_id, place_id, name, units)
              SELECT ${club.id}, id, 'Plan A', '{1}' FROM p RETURNING id, place_id),
        r AS (INSERT INTO booking_requests (club_id, place_id, space_id, renter_kind,
                renter_person_id, requested_by_person_id, purpose, note, first_starts_at, last_ends_at)
              SELECT ${club.id}, place_id, id, 'person', who, who, 'party', note,
                '2030-05-04T11:00:00Z', '2030-05-04T13:00:00Z'
              FROM s, (VALUES (${vera.id}::uuid, 'Kalas'), (${manager}::uuid, 'Inte Veras')) x(who, note)
              RETURNING id, place_id, space_id)
        INSERT INTO bookings (club_id, request_id, place_id, space_id, starts_at, ends_at)
        SELECT ${club.id}, id, place_id, space_id, '2030-05-04T11:00:00Z', '2030-05-04T13:00:00Z' FROM r`);
      // An exercise Vera wrote (P3.13).
      await tx.execute(sql`
        WITH x AS (SELECT uuidv7() AS i, uuidv7() AS v),
        i AS (INSERT INTO training_items (id, club_id, kind, current_version_id, title, language,
                created_by_person_id)
              SELECT i, ${club.id}, 'exercise', v, 'Kull', 'sv', ${vera.id}::uuid FROM x)
        INSERT INTO training_item_versions (id, club_id, item_id, number, content, created_by_person_id)
        SELECT v, ${club.id}, i, 1, '{"title": "Kull"}', ${vera.id} FROM x`);
      // Chat: Vera's message (edited once) and another member's; a report
      // with the safeguarding officer's note, never in the file.
      const chat = await one<{ id: string }>(sql`
        INSERT INTO chats (club_id, kind, name, visibility)
        VALUES (${club.id}, 'channel', 'Laget', 'open') RETURNING id`);
      const message = await one<{ id: string }>(sql`
        INSERT INTO chat_messages (club_id, chat_id, sender_person_id, body, edited_at)
        VALUES (${club.id}, ${chat.id}, ${vera.id}, 'Hej alla', now()) RETURNING id`);
      await tx.execute(sql`
        INSERT INTO chat_message_versions (club_id, message_id, body, written_at)
        VALUES (${club.id}, ${message.id}, 'Hej', now())`);
      await tx.execute(sql`
        INSERT INTO chat_messages (club_id, chat_id, sender_person_id, body)
        VALUES (${club.id}, ${chat.id}, ${other.id}, 'Någon annans meddelande')`);
      await tx.execute(sql`
        INSERT INTO chat_reports (club_id, chat_id, message_id, reporter_person_id,
          reported_person_id, reason, note)
        VALUES (${club.id}, ${chat.id}, ${message.id}, ${other.id}, ${vera.id}, 'other',
          'Rapportanteckning om Vera')`);
      // Documents: Vera's clean version (stored) and the manager's next one; a signature.
      const doc = await one<{ id: string }>(sql`
        WITH au AS (INSERT INTO audiences (club_id) VALUES (${club.id}) RETURNING id),
        e AS (INSERT INTO audience_entries (club_id, audience_id, kind, group_id)
              SELECT ${club.id}, id, 'group', ${group.id} FROM au),
        f AS (INSERT INTO document_folders (club_id, group_id, name, audience_id)
              SELECT ${club.id}, ${group.id}, 'Protokoll', id FROM au RETURNING id)
        INSERT INTO documents (club_id, folder_id, group_id, name)
        SELECT ${club.id}, id, ${group.id}, 'Årsmöte' FROM f RETURNING id`);
      const version = await one<{ id: string; object_key: string }>(sql`
        INSERT INTO document_versions (club_id, document_id, group_id, number, object_key,
          file_name, size, content_type, status, uploaded_by_person_id, uploaded_at)
        VALUES (${club.id}, ${doc.id}, ${group.id}, 1, 'documents/export-test/' || ${doc.id} || '/1',
          'Årsmöte/2030.pdf', ${documentBytes.length}, 'application/pdf', 'clean', ${vera.id}, now())
        RETURNING id, object_key`);
      await tx.execute(sql`
        INSERT INTO document_versions (club_id, document_id, group_id, number, object_key,
          file_name, size, content_type, status, uploaded_by_person_id)
        VALUES (${club.id}, ${doc.id}, ${group.id}, 2, 'documents/export-test/' || ${doc.id} || '/2',
          'Annan.pdf', 1, 'application/pdf', 'clean', ${manager})`);
      await tx.execute(sql`
        INSERT INTO document_signatures (club_id, version_id, signer_person_id, role)
        VALUES (${club.id}, ${version.id}, ${vera.id}, 'adjuster')`);
      // Car pools: Vera drives (the manager has a seat) and has a seat in the manager's car.
      const offer = await one<{ id: string }>(sql`
        INSERT INTO carpool_offers (club_id, activity_id, driver_person_id, direction, seats, note)
        VALUES (${club.id}, ${match.activity.id}, ${vera.id}, 'out', 3, 'Plats för en väska') RETURNING id`);
      await tx.execute(sql`
        INSERT INTO carpool_bookings (club_id, offer_id, passenger_person_id, booked_by_person_id)
        VALUES (${club.id}, ${offer.id}, ${manager}, ${manager})`);
      await tx.execute(sql`
        WITH o AS (INSERT INTO carpool_offers (club_id, activity_id, driver_person_id, direction, seats)
                   VALUES (${club.id}, ${match.activity.id}, ${manager}, 'back', 2) RETURNING id)
        INSERT INTO carpool_bookings (club_id, offer_id, passenger_person_id, booked_by_person_id)
        SELECT ${club.id}, id, ${vera.id}, ${vera.id} FROM o`);
      // Duties: a shift of the group with a quota, a swap, days away.
      await tx.execute(sql`
        WITH dt AS (INSERT INTO duty_types (club_id, name) VALUES (${club.id}, 'Kiosk') RETURNING id),
        se AS (INSERT INTO seasons (club_id, name, starts_on, ends_on)
               VALUES (${club.id}, '2030', '2030-01-01', '2030-12-31') RETURNING id),
        q AS (INSERT INTO duty_quotas (club_id, group_id, season_id, shifts_per_player)
              SELECT ${club.id}, ${group.id}, id, 2 FROM se),
        sh AS (INSERT INTO tasks (club_id, group_id, kind, title, starts_at, ends_at, duty_type_id)
               SELECT ${club.id}, ${group.id}, 'duty_shift', 'Kiosken', '2030-05-01T10:00Z',
                 '2030-05-01T12:00Z', id FROM dt RETURNING id),
        asg AS (INSERT INTO task_assignments (club_id, task_id, person_id, counts_for_person_id)
                SELECT ${club.id}, id, ${vera.id}, ${vera.id} FROM sh RETURNING id)
        INSERT INTO task_swaps (club_id, assignment_id, kind, created_by_person_id)
        SELECT ${club.id}, id, 'offer', ${vera.id} FROM asg`);
      await tx.execute(sql`
        INSERT INTO duty_unavailability (club_id, person_id, from_date, to_date)
        VALUES (${club.id}, ${vera.id}, '2030-07-01', '2030-07-31')`);
      // An expense claim with a line.
      await tx.execute(sql`
        WITH c AS (INSERT INTO expense_claims (club_id, kind, claimant_person_id, group_id,
                     amount_minor, currency)
                   VALUES (${club.id}, 'mileage', ${vera.id}, ${group.id}, 1000, 'SEK') RETURNING id)
        INSERT INTO expense_claim_lines (club_id, claim_id, description, quantity,
          unit_amount_minor, amount_minor)
        SELECT ${club.id}, id, 'Bortamatch', 4, 250, 1000 FROM c`);
      // A background check and a request (the plugin's reference never in the file).
      await tx.execute(sql`
        INSERT INTO background_checks (club_id, person_id, plugin_id, check_type, issuing_country,
          issued_on, verified_on, verified_by_person_id, method)
        VALUES (${club.id}, ${vera.id}, 'se.rf.registerutdrag', 'extract', 'SE', '2030-01-01',
          '2030-01-02', ${manager}, 'viewed')`);
      await tx.execute(sql`
        INSERT INTO background_check_requests (club_id, person_id, plugin_id, check_type, status,
          plugin_reference)
        VALUES (${club.id}, ${vera.id}, 'se.rf.registerutdrag', 'extract', 'requested',
          'plugin-ref-4711')`);
      await tx.execute(sql`
        UPDATE background_check_requests SET status = 'submitted'
        WHERE club_id = ${club.id} AND person_id = ${vera.id}`);
      // An action item assigned to Vera; an automation's message and task about her.
      await tx.execute(sql`
        WITH tk AS (INSERT INTO tasks (club_id, kind, title) VALUES (${club.id}, 'action_item',
          'Boka buss') RETURNING id)
        INSERT INTO task_assignments (club_id, task_id, person_id) SELECT ${club.id}, id, ${vera.id} FROM tk`);
      await tx.execute(sql`
        WITH tk AS (INSERT INTO tasks (club_id, kind, title, about_person_id)
                    VALUES (${club.id}, 'automation', 'Välkomstsamtal', ${vera.id}) RETURNING id)
        INSERT INTO task_assignments (club_id, task_id, person_id) SELECT ${club.id}, id, ${manager} FROM tk`);
      await tx.execute(sql`
        INSERT INTO applets (key, publisher_club_id, status, trigger_key)
        VALUES ('club.export.welcome', ${club.id}, 'private', 'member.joined')`);
      await tx.execute(sql`
        WITH av AS (INSERT INTO applet_versions (applet_id, version, manifest, checksum)
               SELECT id, '1.0.0', '{}', repeat('a', 64) FROM applets
               WHERE key = 'club.export.welcome' RETURNING id),
        ins AS (INSERT INTO automation_installations (club_id, applet_version_id, trigger_key, name,
                 run_as_person_id)
               SELECT ${club.id}, id, 'member.joined', 'Välkomst', ${manager} FROM av RETURNING id),
        ru AS (INSERT INTO automation_runs (club_id, installation_id, occurrence_key, subject_type,
                 subject_person_id, status)
               SELECT ${club.id}, id, 'export', 'person', ${vera.id}, 'done' FROM ins RETURNING id)
        INSERT INTO automation_messages (club_id, run_id, step, kind, title, body, "values",
          about_person_id)
        SELECT ${club.id}, id, 0, 'subject', '{"sv":"Välkommen till {club_name}"}',
          '{"sv":"Hej {person_givenName}, välkommen till {club_name}!"}',
          ${JSON.stringify({ vars: { club: club.name } })}::jsonb, ${vera.id} FROM ru`);
      return { message: message.id, version: version.id, objectKey: version.object_key };
    });
    await storage.putObject(ids.objectKey, documentBytes, "application/pdf");

    const request = await s.dataExports.request(actor(vera.id), vera.id, "sv");
    expect(await runDataExport(exportDeps, request.id)).toBe("ready");
    const [listed] = await s.dataExports.list(actor(vera.id), { after: null, limit: 10 });
    const file = await storage.getObject(listed!.objectKey!, { maxBytes: 20 * 1024 * 1024 });
    const entries = unzipSync(new Uint8Array(file!));
    const text = (name: string) => new TextDecoder().decode(entries[name]);
    const json = text("data.json");
    type ExportRow = Record<string, unknown>;
    const data = JSON.parse(json) as {
      parts: { controller: string; clubId?: string; sections: Record<string, ExportRow[]> }[];
    };
    const platform = data.parts.find((p) => p.controller === "platform")!.sections;
    const own = data.parts.find((p) => p.clubId === club.id)!.sections;

    expect(platform.clothingSizes).toEqual([
      expect.objectContaining({ top: "M", bottom: "L", shoe: "40" }),
    ]);
    const picturePath = `files/pictures/${common}.webp`;
    expect(platform.pictures).toEqual([
      expect.objectContaining({ id: common, current: true, file: picturePath }),
    ]);
    expect(Buffer.from(entries[picturePath]!)).toEqual(pictureBytes);
    expect(own.pictures).toEqual([
      expect.objectContaining({ id: clubPicture, status: "processing", file: null }),
    ]);
    expect(own.groupMemberships).toEqual([
      expect.objectContaining({ jerseyNumber: 7, details: { own_x: true } }),
    ]);
    expect(own.badges).toEqual([
      expect.objectContaining({ name: "Knopar", awardedOn: "2026-05-01" }),
    ]);
    expect(own.publicPosts).toEqual([
      expect.objectContaining({ title: "Av Vera", body: "Text", status: "draft" }),
    ]);
    expect(own.publicAppearances).toHaveLength(2);
    expect(own.publicAppearances).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "mention", title: "Om Vera" }),
        expect.objectContaining({ kind: "picture", title: "Om Vera", alt: "Vera skjuter" }),
      ]),
    );
    expect(own.bookingRequests).toEqual([
      expect.objectContaining({
        placeName: "Hallen",
        spaceName: "Plan A",
        note: "Kalas",
        times: [expect.objectContaining({ status: "requested" })],
      }),
    ]);
    expect(own.trainingItems).toEqual([
      expect.objectContaining({ status: "draft", version: 1, content: { title: "Kull" } }),
    ]);

    expect(own.chatMessages).toEqual([
      expect.objectContaining({
        id: ids.message,
        chatName: "Laget",
        body: "Hej alla",
        earlierVersions: [expect.objectContaining({ body: "Hej" })],
      }),
    ]);
    const documentPath = `files/${club.id}/documents/${ids.version}/Årsmöte_2030.pdf`;
    expect(own.documents).toEqual([
      expect.objectContaining({ documentName: "Årsmöte", number: 1, file: documentPath }),
    ]);
    expect(Buffer.from(entries[documentPath]!)).toEqual(documentBytes);
    expect(Object.keys(entries).sort()).toEqual(
      ["data.json", "index.html", picturePath, documentPath].sort(),
    );
    expect(own.documentSignatures).toEqual([expect.objectContaining({ role: "adjuster" })]);

    expect(own.carpoolOffers).toEqual([
      expect.objectContaining({ seats: 3, seatsBooked: 1, note: "Plats för en väska" }),
    ]);
    expect(own.carpoolBookings).toEqual([
      expect.objectContaining({ driverPersonId: manager, passengerPersonId: vera.id }),
    ]);
    expect(own.dutyShifts).toEqual([
      expect.objectContaining({ dutyType: "Kiosk", title: "Kiosken", status: "planned" }),
    ]);
    expect(own.dutyQuotas).toEqual([
      expect.objectContaining({ seasonName: "2030", shiftsPerPlayer: 2, done: 0, planned: 1 }),
    ]);
    expect(own.dutySwaps).toHaveLength(1);
    expect(own.dutyUnavailability).toEqual([
      expect.objectContaining({ fromDate: "2030-07-01", toDate: "2030-07-31" }),
    ]);
    expect(own.expenseClaims).toEqual([
      expect.objectContaining({ kind: "mileage", amountMinor: 1000, groupName: "P2014" }),
    ]);
    expect(own.expenseClaimLines).toEqual([expect.objectContaining({ quantity: 4 })]);
    expect(own.backgroundChecks).toEqual([
      expect.objectContaining({ checkType: "extract", verifiedOn: "2030-01-02", method: "viewed" }),
    ]);
    expect(own.backgroundCheckRequests).toEqual([expect.objectContaining({ status: "submitted" })]);
    expect(own.clubMessages).toEqual([
      expect.objectContaining({
        title: `Välkommen till ${club.name}`,
        body: `Hej Vera, välkommen till ${club.name}!`,
        aboutPersonId: vera.id,
      }),
    ]);
    expect(own.tasks!.map((task) => task.title).sort()).toEqual(["Boka buss", "Välkomstsamtal"]);

    // The club's notes, others' messages and the plugin's reference: nowhere,
    // history included.
    for (const content of [json, text("index.html")]) {
      expect(content).not.toContain("Rapportanteckning");
      expect(content).not.toContain("Någon annans meddelande");
      expect(content).not.toContain("plugin-ref-4711");
      expect(content).not.toContain("Annan.pdf");
    }
    expect(own.history!.some((h) => h.tableName === "public.background_check_requests")).toBe(true);
    expect(text("index.html")).not.toMatch(/<script|https?:\/\//);
  });

  it("allows three requests a day", async () => {
    const p = await buildPerson(s);
    for (let i = 0; i < 3; i++) await s.dataExports.request(actor(p.id), p.id, "en");
    await expect(s.dataExports.request(actor(p.id), p.id, "en")).rejects.toSatisfy(
      isError("export_limit_reached"),
    );
  });
});

describe("account deletion", () => {
  it("is refused while roles, ownerships or invoices remain, each named with the club", async () => {
    const club = await buildClub(s);
    const coach = await buildPerson(s);
    await s.memberships.addMember(club.ctx, coach.id);
    const group = await s.groups.createGroup(club.ctx, { name: "F2016", kind: "team" });
    await s.groups.addOwner(club.ctx, group.id, coach.id, "club_manager");

    const preview = await s.erasure.deletionPreview(actor(coach.id));
    expect(preview.blockers).toEqual([
      expect.objectContaining({
        clubId: club.id,
        code: "roles_must_be_removed",
        assignments: [expect.objectContaining({ kind: "group_owner", groupName: "F2016" })],
      }),
    ]);
    await expect(s.erasure.scheduleDeletion(actor(coach.id), [])).rejects.toSatisfy(
      isError("erasure_blocked"),
    );

    // The last club manager hands over first.
    const managerPreview = await s.erasure.deletionPreview(actor(club.manager.id));
    expect(managerPreview.blockers.map((b) => b.code)).toContain("last_club_manager");

    const owes = await buildPerson(s);
    await s.memberships.addMember(club.ctx, owes.id);
    owing.add(owes.id);
    const owed = await s.erasure.deletionPreview(actor(owes.id));
    expect(owed.blockers).toEqual([
      expect.objectContaining({ code: "outstanding_invoices", count: 2, contactRole: "treasurer" }),
    ]);
    owing.delete(owes.id);
  });

  it("runs after the grace period: leaves the clubs, ends guardianships, erases, revokes, deletes the login", async () => {
    const club = await buildClub(s);
    const family = await buildFamily(s, { club });
    await s.memberships.addMember(club.ctx, family.guardian.id);
    // A child without a login whose only guardian with a login is the guardian.
    const { child: solo } = await s.guardianships.addChild(actor(family.guardian.id), {
      givenName: "Solo",
      familyName: "Barn",
      birthDate: "2018-05-05",
    });
    await t.query(
      "admin",
      "UPDATE accounts SET idp_subject = 'zitadel-user-1' WHERE person_id = $1",
      [family.guardian.id],
    );
    await s.payouts.putAccount(actor(family.guardian.id, club.id), {
      kind: "bankgiro",
      number: "5805-6201",
      holder: "Elsa Testsson",
    });
    // What several migrations add to the erasure (P3.15's booking, P3.9's claims,
    // P3.13's training library).
    await t.query(
      "admin",
      `WITH x AS (SELECT uuidv7() AS i, uuidv7() AS v),
        i AS (INSERT INTO training_items (id, club_id, kind, status, shown_at, current_version_id,
                title, language, created_by_person_id)
              SELECT i, $1, 'exercise', 'club', now(), v, 'Kull', 'sv', $2::uuid FROM x)
       INSERT INTO training_item_versions (id, club_id, item_id, number, content, created_by_person_id)
       SELECT v, $1, i, 1, '{"title": "Kull"}', $2 FROM x`,
      [club.id, family.guardian.id],
    );
    await t.query(
      "admin",
      `WITH l AS (INSERT INTO locations (club_id, name) VALUES ($1, 'Hallen') RETURNING id),
        p AS (INSERT INTO booking_places (club_id, location_id, unit_count)
              SELECT $1, id, 1 FROM l RETURNING id),
        s AS (INSERT INTO booking_spaces (club_id, place_id, name, units)
              SELECT $1, id, 'Plan A', '{1}' FROM p RETURNING id, place_id)
       INSERT INTO booking_requests (club_id, place_id, space_id, renter_kind, renter_person_id,
         requested_by_person_id, purpose, note, first_starts_at, last_ends_at)
       SELECT $1, place_id, id, 'person', $2, $2, 'party', 'Hemlig anteckning',
         '2030-05-04T11:00:00Z', '2030-05-04T13:00:00Z' FROM s`,
      [club.id, family.guardian.id],
    );
    await t.query(
      "admin",
      `INSERT INTO expense_claims (club_id, kind, claimant_person_id, amount_minor, currency, status,
         decided_at, decided_by_person_id, paid_on, receipt_status, explanation, reason,
         paid_note)
       VALUES ($1, 'purchase', $2, 100, 'SEK', 'paid', now(), $3, current_date, 'explained', 'Tappat',
         'Hemligt skäl', 'Hemlig betalning')`,
      [club.id, family.guardian.id, club.manager.id],
    );
    const me = actor(family.guardian.id);
    const preview = await s.erasure.deletionPreview(me);
    // Elsa has a second guardian with a login; Solo has only this one.
    expect(preview.wards.map((w) => w.personId)).toEqual([solo.id]);

    const request = await s.erasure.scheduleDeletion(me, [solo.id]);
    expect(request.scheduledFor.getTime()).toBeGreaterThan(Date.now() + 13 * 86_400_000);
    await expect(s.erasure.scheduleDeletion(me, [])).rejects.toSatisfy(isError("erasure_pending"));
    expect((await s.erasure.pendingDeletion(me))?.scheduledFor).toEqual(request.scheduledFor);

    // Cancelled and scheduled again.
    await s.erasure.cancelDeletion(me);
    expect(await s.erasure.pendingDeletion(me)).toBeNull();
    await s.erasure.scheduleDeletion(me, [solo.id]);

    // Not yet due: nothing happens.
    expect(await runDueErasures(erasureDeps)).toBe(0);
    await graceOver(family.guardian.id);
    expect(await runDueErasures(erasureDeps)).toBe(1);

    const { rows: person } = await t.query<{ given_name: string; anonymized_at: Date | null }>(
      "admin",
      "SELECT given_name, anonymized_at FROM people WHERE id = ANY($1) ORDER BY id",
      [[family.guardian.id, solo.id]],
    );
    expect(person.every((p) => p.given_name === "" && p.anonymized_at !== null)).toBe(true);
    const { rows: memberships } = await t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM club_memberships WHERE person_id = $1 AND valid_to IS NULL",
      [family.guardian.id],
    );
    expect(memberships[0]!.n).toBe(0);
    const { rows: guardianships } = await t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM guardianships WHERE guardian_person_id = $1 AND valid_to IS NULL",
      [family.guardian.id],
    );
    expect(guardianships[0]!.n).toBe(0);
    const { rows: accounts } = await t.query(
      "admin",
      "SELECT id FROM expense_payout_accounts WHERE person_id = $1",
      [family.guardian.id],
    );
    expect(accounts).toEqual([]);
    const { rows: exercises } = await t.query(
      "admin",
      `SELECT i.created_by_person_id AS author, v.created_by_person_id AS "savedBy"
       FROM training_items i JOIN training_item_versions v ON v.item_id = i.id
       WHERE i.club_id = $1 AND i.title = 'Kull' AND i.shown_at IS NOT NULL`,
      [club.id],
    );
    expect(exercises).toEqual([{ author: null, savedBy: null }]);
    const { rows: written } = await t.query<{ kept: number; found: number }>(
      "admin",
      `SELECT (SELECT count(*) FROM booking_requests WHERE renter_person_id = $1 AND note IS NULL)::int
           + (SELECT count(*) FROM expense_claims WHERE claimant_person_id = $1
              AND reason IS NULL AND paid_note IS NULL)::int AS kept,
         (SELECT count(*) FROM history.record_changes
          WHERE table_name IN ('public.booking_requests', 'public.expense_claims') AND club_id = $2
            AND concat(old_values, new_values) LIKE '%Hemlig%')::int AS found`,
      [family.guardian.id, club.id],
    );
    expect(written).toEqual([{ kept: 2, found: 0 }]);
    const { rows: ledger } = await t.query<{ reason: string }>(
      "admin",
      "SELECT reason FROM privacy.deletion_ledger WHERE person_id = ANY($1) ORDER BY reason",
      [[family.guardian.id, solo.id]],
    );
    expect(ledger.map((l) => l.reason)).toEqual(["account_deleted", "ward_erased"]);
    expect(revoked).toContain(family.guardian.id);
    expect(deletedUsers).toEqual(["zitadel-user-1"]);
    expect(denied).toEqual(["zitadel-user-1"]);
    const { rows: done } = await t.query<{ status: string; pending_idp_subject: string | null }>(
      "admin",
      "SELECT status, pending_idp_subject FROM erasure_requests WHERE person_id = $1 AND status <> 'cancelled'",
      [family.guardian.id],
    );
    expect(done).toEqual([{ status: "done", pending_idp_subject: null }]);
    const { rows: unerased } = await t.query("admin", "SELECT * FROM privacy.unerased_people()");
    expect(unerased).toEqual([]);

    // Running again changes nothing.
    expect(await runDueErasures(erasureDeps)).toBe(0);
  });

  it("is not done while the login remains in Zitadel, and never gives up (SEC-003)", async () => {
    const p = await buildPerson(s);
    const subject = `zitadel-${p.id}`;
    await t.query("admin", "UPDATE accounts SET idp_subject = $1 WHERE person_id = $2", [
      subject,
      p.id,
    ]);
    await s.erasure.scheduleDeletion(actor(p.id), []);
    await graceOver(p.id);
    const state = async () => {
      const { rows } = await t.query<{
        status: string;
        error_code: string | null;
        waiting: boolean;
        done: boolean;
      }>(
        "admin",
        `SELECT status, error_code, pending_idp_subject IS NOT NULL AS waiting,
                done_at IS NOT NULL AS done
           FROM erasure_requests WHERE person_id = $1`,
        [p.id],
      );
      return rows[0];
    };
    const warnings: object[] = [];
    const logger = { warn: (details: object) => void warnings.push(details) };
    // No client for Zitadel: the database is erased, the request is not done.
    const deps = { ...erasureDeps, logger };
    const { zitadelUsers: _none, ...without } = deps;
    expect(await runDueErasures(without)).toBe(0);
    const { rows: people } = await t.query<{ given_name: string }>(
      "admin",
      "SELECT given_name FROM people WHERE id = $1",
      [p.id],
    );
    expect(people[0]!.given_name).toBe("");
    expect(await state()).toEqual({
      status: "running",
      error_code: "idp_unavailable",
      waiting: true,
      done: false,
    });
    expect(warnings).toEqual([
      expect.objectContaining({ code: "idp_unavailable", attempts: 1 }) as unknown,
    ]);
    expect(JSON.stringify(warnings)).not.toContain(subject);

    // Zitadel is down for hours: tried again every time, long past ten tries.
    const down = {
      ...deps,
      zitadelUsers: { delete: () => Promise.reject(new Error("HTTP 503")) },
    };
    for (let i = 0; i < 12; i++) expect(await runDueErasures(down)).toBe(0);
    expect(await state()).toMatchObject({ status: "running", error_code: "idp_failed" });

    // It never keeps a new request waiting, however few are taken at a time.
    const other = await buildPerson(s);
    await s.erasure.scheduleDeletion(actor(other.id), []);
    await graceOver(other.id);
    expect(await runDueErasures(down, 1)).toBe(1);

    expect(await runDueErasures(deps)).toBe(1);
    expect(deletedUsers).toContain(subject);
    expect(await state()).toEqual({
      status: "done",
      error_code: null,
      waiting: false,
      done: true,
    });
  });

  it("keeps a ward who got a login of their own during the grace period", async () => {
    const family = await buildFamily(s, { club: await buildClub(s) });
    const { child: solo } = await s.guardianships.addChild(actor(family.guardian.id), {
      givenName: "Solo",
      familyName: "Barn",
      birthDate: "2012-05-05",
    });
    const login = (personId: string) =>
      t.query(
        "admin",
        "INSERT INTO accounts (person_id, email, email_verified_at, idp_subject) VALUES ($1, $2, now(), $3)",
        [personId, `own-${personId}@example.test`, `own-${personId}`],
      );
    await s.erasure.scheduleDeletion(actor(family.guardian.id), [solo.id]);
    await s.erasure.scheduleWardErasure(actor(family.coGuardian.id), family.child.id);
    await login(solo.id);
    await login(family.child.id);
    await graceOver(family.guardian.id);
    await graceOver(family.child.id);
    expect(await runDueErasures(erasureDeps)).toBe(1);
    const { rows } = await t.query<{ id: string }>(
      "admin",
      "SELECT id FROM people WHERE id = ANY ($1) AND anonymized_at IS NOT NULL",
      [[family.guardian.id, solo.id, family.child.id]],
    );
    expect(rows).toEqual([{ id: family.guardian.id }]);
    const { rows: stopped } = await t.query(
      "admin",
      "SELECT status, error_code FROM erasure_requests WHERE person_id = $1",
      [family.child.id],
    );
    expect(stopped).toEqual([{ status: "failed", error_code: "blocked" }]);
  });

  it("stops when a role was given during the grace period", async () => {
    const club = await buildClub(s);
    const p = await buildPerson(s);
    await s.memberships.addMember(club.ctx, p.id);
    await s.erasure.scheduleDeletion(actor(p.id), []);
    await s.roles.assignRole(club.ctx, p.id, "registrar");
    await graceOver(p.id);
    await runDueErasures(erasureDeps);
    const { rows } = await t.query<{ status: string; error_code: string }>(
      "admin",
      "SELECT status, error_code FROM erasure_requests WHERE person_id = $1",
      [p.id],
    );
    expect(rows).toEqual([{ status: "failed", error_code: "blocked" }]);
    const { rows: people } = await t.query<{ given_name: string }>(
      "admin",
      "SELECT given_name FROM people WHERE id = $1",
      [p.id],
    );
    expect(people[0]!.given_name).not.toBe("");
  });
});

describe("ward erasure", () => {
  it("the other parent sees it and may cancel; a ward with a login is refused", async () => {
    const club = await buildClub(s);
    const family = await buildFamily(s, { club });
    const request = await s.erasure.scheduleWardErasure(actor(family.guardian.id), family.child.id);
    expect(request.kind).toBe("ward_erasure");
    const seen = await s.erasure.wardPreview(actor(family.coGuardian.id), family.child.id);
    expect(seen.pending?.id).toBe(request.id);
    await s.erasure.cancelWardErasure(actor(family.coGuardian.id), family.child.id);
    expect(await auditActionsOf(t, request.id)).toEqual([
      "person.erasure.scheduled",
      "person.erasure.cancelled",
    ]);

    await t.query(
      "admin",
      "INSERT INTO accounts (person_id, email, email_verified_at, idp_subject) VALUES ($1, $2, now(), 'kid')",
      [family.child.id, `kid-${family.child.id}@example.test`],
    );
    await expect(
      s.erasure.scheduleWardErasure(actor(family.guardian.id), family.child.id),
    ).rejects.toSatisfy(isError("ward_has_login"));

    // Not a ward of the caller: not found.
    const stranger = await buildPerson(s);
    await expect(s.erasure.wardPreview(actor(stranger.id), family.child.id)).rejects.toSatisfy(
      isError("not_found"),
    );
  });
});
