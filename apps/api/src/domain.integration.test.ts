// SPDX-License-Identifier: AGPL-3.0-only
// Tenant isolation for every club-owned table (club_id NOT NULL; a nullable
// club_id is a reference from a global table): a person of club B cannot read,
// change or create club A's rows. The table list comes from the database, so
// a new club-owned table without a fixture row here fails the test.
import { sql } from "@laganda/db";
import { expectTenantIsolation } from "@laganda/db/testing";
import { describe, expect, it } from "vitest";

import { actor, buildClub, buildFamily, buildPerson } from "./testing/builders.ts";
import { useCoreDatabase } from "./testing/core.ts";

const c = useCoreDatabase();

/** Club-owned tables the app role may not update at all. */
const IMMUTABLE = [
  // The units of confirmed bookings (P3.15): written and removed, never changed.
  "booking_occupancies",
  // A match's event log (P3.22).
  "match_events",
  // What an exercise said, version by version (P3.13).
  "training_item_versions",
  "training_session_blocks",
  "training_version_pictures",
  // What of it was shared with other clubs, and when (part C).
  "training_publications",
  "club_privacy_policies",
  "club_setting_decisions",
  "consent_texts",
  "register_sort_keys",
  // Kept by triggers from the posted vouchers (P3.10).
  "accounting_period_sums",
];

describe("tenant isolation of club-owned tables", () => {
  it("covers every table with club_id, plus clubs", async () => {
    const a = await buildClub(c.s);
    const b = await buildClub(c.s);
    const member = await buildPerson(c.s);
    await c.s.memberships.addMember(a.ctx, member.id);
    const group = await c.s.groups.createGroup(a.ctx, {
      name: "F2017",
      kind: "team",
      admissionMode: "waitlist",
    });
    await c.s.memberships.addToGroup(a.ctx, group.id, member.id);
    await c.s.groups.addOwner(a.ctx, group.id, member.id, "club_manager");
    await c.s.roles.proposeHandover(a.ctx, member.id);
    const season = await c.s.groups.createSeason(a.ctx, {
      name: "2026",
      startsOn: "2026-01-01",
      endsOn: "2026-12-31",
    });
    await c.s.groups.setGroupSeason(a.ctx, group.id, season.id, { capacity: 10 });
    const family = await buildFamily(c.s);
    // Activities (P1.4): a location, a match there, and a series (sessions, groups, calendar entries).
    const hall = await c.s.activities.createLocation(a.ctx, { name: "Sporthallen" });
    await c.s.activities.createActivity(a.ctx, group.id, {
      kind: "match",
      title: "Match",
      startsAt: "2026-11-07T10:00:00Z",
      endsAt: "2026-11-07T11:30:00Z",
      locationId: hall.id,
    });
    await c.s.activities.createSeries(a.ctx, group.id, {
      title: "Träning",
      slots: [{ weekday: 2, startTime: "18:00", durationMinutes: 90 }],
      startsOn: "2026-11-01",
      endsOn: "2026-11-30",
      locationId: hall.id,
    });
    await c.t.db.withTenant(a.ctx, async (tx) => {
      await tx.execute(sql`
        INSERT INTO employments (club_id, person_id, title, employment_type, starts_on)
        VALUES (${a.id}, ${member.id}, 'Administrator', 'hourly', '2026-01-01')`);
      await tx.execute(sql`
        INSERT INTO consents (club_id, person_id, purpose, text_version, given_by_person_id)
        VALUES (${a.id}, ${member.id}, 'photo_publication', 'default:1', ${member.id})`);
      await tx.execute(sql`
        INSERT INTO group_waitlist_entries (club_id, group_id, person_id, requested_by_person_id)
        VALUES (${a.id}, ${group.id}, ${family.child.id}, ${family.guardian.id})`);
      await tx.execute(sql`
        INSERT INTO club_phone_numbers (club_id, label, number, sort_order)
        VALUES (${a.id}, 'Kansli', '+46 8 000 00 00', 0)`);
      await tx.execute(sql`
        INSERT INTO join_requests (club_id, person_id, requested_by_person_id)
        VALUES (${a.id}, ${family.child.id}, ${family.guardian.id})`);
      await tx.execute(sql`
        INSERT INTO invitations (club_id, kind, email, token_hash, expires_at, created_by_person_id)
        VALUES (${a.id}, 'email', 'nora@example.test', 'hash', now() + interval '7 days', ${a.manager.id})`);
      await tx.execute(sql`
        INSERT INTO invitation_acceptances (club_id, invitation_id, person_id)
        SELECT ${a.id}, id, ${member.id} FROM invitations WHERE club_id = ${a.id}`);
      // The invitation's group with the participant role (P1.15 A4).
      await tx.execute(sql`
        INSERT INTO invitation_groups (club_id, invitation_id, group_id, role_id)
        SELECT ${a.id}, i.id, ${group.id}, r.id FROM invitations i, roles r
        WHERE i.club_id = ${a.id} AND r.club_id = ${a.id} AND r.scope = 'group'
          AND r.template_key = 'member'`);
      // A suspension request (P1.15 A3) against the member.
      await tx.execute(sql`
        INSERT INTO administrator_suspensions (club_id, target_person_id, requested_by_person_id,
          reason, expires_at)
        VALUES (${a.id}, ${member.id}, ${a.manager.id}, 'other', now() + interval '3 days')`);
      await tx.execute(sql`
        INSERT INTO club_manager_reassignments (club_id, person_id, operator_person_id, reason)
        VALUES (${a.id}, ${member.id}, ${family.guardian.id}, 'Board minutes 2026-03')`);
      await tx.execute(sql`
        INSERT INTO member_exports (club_id, requested_by_person_id, columns)
        VALUES (${a.id}, ${a.manager.id}, '{name}')`);
      // A case with the support (P3.26 part D), with access given.
      await tx.execute(sql`
        WITH c AS (
          INSERT INTO support_cases (club_id, created_by_person_id, app_version)
          VALUES (${a.id}, ${a.manager.id}, 'test') RETURNING id, club_id),
        m AS (
          INSERT INTO support_case_messages (club_id, case_id, from_support, author_person_id, body_sealed)
          SELECT club_id, id, false, ${a.manager.id}, 'sealed' FROM c)
        INSERT INTO support_access_grants (club_id, case_id, granted_by_person_id, expires_at)
        SELECT club_id, id, ${a.manager.id}, now() + interval '1 day' FROM c`);
      await tx.execute(sql`
        INSERT INTO member_imports (club_id, created_by_person_id, status, options)
        VALUES (${a.id}, ${a.manager.id}, 'review', '{}')`);
      await tx.execute(sql`
        INSERT INTO member_import_rows (club_id, import_id, row_number, cells)
        SELECT ${a.id}, id, 1, 'sealed' FROM member_imports WHERE club_id = ${a.id}`);
      // Responses and attendance (P1.5) to the match.
      await tx.execute(sql`
        INSERT INTO activity_responses (club_id, activity_id, person_id, status, responded_by_person_id)
        SELECT ${a.id}, id, ${member.id}, 'attending', ${member.id} FROM activities
        WHERE club_id = ${a.id} AND kind = 'match'`);
      await tx.execute(sql`
        INSERT INTO attendance_records (club_id, activity_id, person_id, status, recorded_by_person_id)
        SELECT ${a.id}, id, ${member.id}, 'present', ${a.manager.id} FROM activities
        WHERE club_id = ${a.id} AND kind = 'match'`);
      // A call-up (#19) to the match.
      await tx.execute(sql`
        INSERT INTO activity_invitees (club_id, activity_id, person_id, invited_by_person_id)
        SELECT ${a.id}, id, ${member.id}, ${a.manager.id} FROM activities
        WHERE club_id = ${a.id} AND kind = 'match'`);
      // P2.10: a series' call-up, an exception on a session, a revoked call-up.
      await tx.execute(sql`
        INSERT INTO activity_series_invitees (club_id, series_id, person_id, added_by_person_id)
        SELECT ${a.id}, id, ${member.id}, ${a.manager.id} FROM activity_series
        WHERE club_id = ${a.id} LIMIT 1`);
      await tx.execute(sql`
        INSERT INTO activity_invitee_overrides (club_id, activity_id, person_id, kind, set_by_person_id)
        SELECT ${a.id}, id, ${member.id}, 'removed', ${a.manager.id} FROM activities
        WHERE club_id = ${a.id} AND series_id IS NOT NULL LIMIT 1`);
      await tx.execute(sql`
        INSERT INTO activity_callup_revocations (club_id, activity_id, person_id, reason, revoked_by_person_id)
        SELECT ${a.id}, id, ${member.id}, 'Too many', ${a.manager.id} FROM activities
        WHERE club_id = ${a.id} AND kind = 'match'`);
    });
    // An event (P1.6) with its group, the match, and a registration.
    const event = await c.s.events.createEvent(a.ctx, {
      title: "Cup",
      audience: "groups",
      groupIds: [group.id],
      startsAt: "2026-11-07T09:00:00Z",
      endsAt: "2026-11-07T16:00:00Z",
      registrationClosesAt: "2026-11-01T20:00:00Z",
      publish: true,
    });
    // Watches (P3.19): a feed club A added and one of its items (global
    // rows, written by the system), followed and read in the club below.
    const { rows: watched } = await c.t.query<{ item: string; source: string }>(
      "admin",
      `WITH src AS (INSERT INTO watch_sources (kind, url, added_by_club_id)
         VALUES ('feed', 'https://fixture.example.org/feed.xml', $1) RETURNING id)
       INSERT INTO watch_items (source_id, guid, title, sort_at)
       SELECT id, 'fixture', 'Fixture', now() FROM src RETURNING id AS item, source_id AS source`,
      [a.id],
    );
    await c.t.db.withTenant(a.ctx, async (tx) => {
      await tx.execute(sql`
        INSERT INTO event_activities (club_id, event_id, activity_id)
        SELECT ${a.id}, ${event.event.id}, id FROM activities
        WHERE club_id = ${a.id} AND kind = 'match'`);
      await tx.execute(sql`
        INSERT INTO event_registrations (club_id, event_id, person_id, registered_by_person_id, status)
        VALUES (${a.id}, ${event.event.id}, ${member.id}, ${member.id}, 'confirmed')`);
      // Who the event is sent to (P2.7e).
      await tx.execute(sql`
        INSERT INTO event_invitees (club_id, event_id, person_id, invited_by_person_id)
        VALUES (${a.id}, ${event.event.id}, ${member.id}, ${a.manager.id})`);
      // Privacy (P1.8a): a club text, a board decision and the policy version it published.
      await tx.execute(sql`
        INSERT INTO consent_texts (club_id, purpose, version, texts, published_by_person_id)
        VALUES (${a.id}, 'photo_publication', 1, '{"sv": "Klubben får publicera bilder."}', ${a.manager.id})`);
      await tx.execute(sql`
        INSERT INTO club_setting_decisions (club_id, body, decided_on, reference, effective_from, settings, recorded_by_person_id)
        VALUES (${a.id}, 'board', current_date, '§ 7', current_date + 30,
                '{"former_member_retention_months": 12}', ${a.manager.id})`);
      await tx.execute(sql`
        INSERT INTO club_privacy_policies (club_id, version, template_version, settings, effective_from)
        VALUES (${a.id}, 1, 1, '{}', current_date)`);
      // Chat (P2.1): a channel of the group with a member, a message, an
      // earlier version, a prepared attachment and a reaction.
      await tx.execute(sql`
        WITH c AS (
          INSERT INTO chats (club_id, kind, name, visibility) VALUES (${a.id}, 'channel', 'Fixture', 'open')
          RETURNING id),
        g AS (INSERT INTO chat_groups (club_id, chat_id, group_id) SELECT ${a.id}, id, ${group.id} FROM c),
        m AS (INSERT INTO chat_members (club_id, chat_id, person_id, reason)
              SELECT ${a.id}, id, ${member.id}, 'creator' FROM c),
        msg AS (INSERT INTO chat_messages (club_id, chat_id, sender_person_id, body)
                SELECT ${a.id}, id, ${member.id}, 'Hej' FROM c RETURNING id),
        v AS (INSERT INTO chat_message_versions (club_id, message_id, body, written_at)
              SELECT ${a.id}, id, 'Hj', now() FROM msg),
        f AS (INSERT INTO chat_message_attachments (club_id, message_id, object_key, file_name, content_type, size_bytes)
              SELECT ${a.id}, id, 'chat/fixture', 'a.txt', 'text/plain', 1 FROM msg),
        r AS (INSERT INTO chat_reactions (club_id, message_id, person_id, emoji)
              SELECT ${a.id}, id, ${member.id}, '👍' FROM msg),
        -- Child safety (P2.1 part B): a report, a request to read, a mute.
        rep AS (INSERT INTO chat_reports (club_id, chat_id, reporter_person_id, reason)
                SELECT ${a.id}, id, ${member.id}, 'other' FROM c RETURNING id),
        rr AS (INSERT INTO chat_report_reads (club_id, report_id, requested_by_person_id)
               SELECT ${a.id}, id, ${a.manager.id} FROM rep)
        INSERT INTO chat_mutes (club_id, person_id, muted_by_person_id, until)
        VALUES (${a.id}, ${member.id}, ${a.manager.id}, now() + interval '1 hour')`);
      // The file archive (P2.2): the group's folder with its audience, a file and a version.
      await tx.execute(sql`
        WITH au AS (INSERT INTO audiences (club_id) VALUES (${a.id}) RETURNING id),
        e AS (INSERT INTO audience_entries (club_id, audience_id, kind, group_id)
              SELECT ${a.id}, id, 'group', ${group.id} FROM au),
        f AS (INSERT INTO document_folders (club_id, group_id, name, audience_id)
              SELECT ${a.id}, ${group.id}, 'Fixture', id FROM au RETURNING id),
        d AS (INSERT INTO documents (club_id, folder_id, group_id, name)
              SELECT ${a.id}, id, ${group.id}, 'Fixture.pdf' FROM f RETURNING id)
        INSERT INTO document_versions (club_id, document_id, group_id, number, object_key, file_name,
          size, content_type)
        SELECT ${a.id}, id, ${group.id}, 1, 'documents/fixture/' || id, 'Fixture.pdf', 1,
          'application/pdf' FROM d`);
      // Part B: the file on the event's notice, a storage limit, a bookmark.
      await tx.execute(sql`
        INSERT INTO notice_attachments (club_id, event_id, document_id)
        SELECT ${a.id}, ${event.event.id}, id FROM documents WHERE club_id = ${a.id} LIMIT 1`);
      await tx.execute(sql`
        INSERT INTO storage_quotas (club_id, group_id, limit_bytes) VALUES (${a.id}, ${group.id}, 1000)`);
      await tx.execute(sql`
        INSERT INTO document_views (club_id, person_id, group_id, last_seen_at)
        VALUES (${a.id}, ${member.id}, ${group.id}, now())`);
      // Announcements (P2.3): one sent to the group's audience, read by the member.
      await tx.execute(sql`
        WITH an AS (INSERT INTO announcements (club_id, group_id, audience_id, title, body, channels, sent_at)
                    SELECT ${a.id}, ${group.id}, audience_id, 'Fixture', 'Text', '{board}', now()
                    FROM document_folders WHERE club_id = ${a.id} LIMIT 1 RETURNING id)
        INSERT INTO announcement_reads (club_id, announcement_id, person_id)
        SELECT ${a.id}, id, ${member.id} FROM an`);
      // Meetings and tasks (P2.4 part B): the event's agenda with a decision,
      // a paper and an action item, its minutes, and a template.
      await tx.execute(sql`
        WITH i AS (INSERT INTO meeting_agenda_items (club_id, event_id, position, title)
                   VALUES (${a.id}, ${event.event.id}, 1, 'Fixture') RETURNING id),
        d AS (INSERT INTO meeting_decisions (club_id, item_id, position, text)
              SELECT ${a.id}, id, 1, 'Beslut' FROM i),
        p AS (INSERT INTO agenda_item_documents (club_id, item_id, document_id)
              SELECT ${a.id}, i.id, doc.id FROM i,
                (SELECT id FROM documents WHERE club_id = ${a.id} LIMIT 1) doc),
        m AS (INSERT INTO meeting_minutes (club_id, event_id, document_id)
              SELECT ${a.id}, ${event.event.id}, id FROM documents WHERE club_id = ${a.id} LIMIT 1),
        tk AS (INSERT INTO tasks (club_id, kind, title, source_agenda_item_id)
               SELECT ${a.id}, 'action_item', 'Fixture', id FROM i RETURNING id)
        INSERT INTO task_assignments (club_id, task_id, person_id)
        SELECT ${a.id}, id, ${member.id} FROM tk`);
      // Signing (P2.4 part C): a signer named on the fixture version.
      await tx.execute(sql`
        INSERT INTO document_signatures (club_id, version_id, signer_person_id, role)
        SELECT ${a.id}, id, ${member.id}, 'chair' FROM document_versions WHERE club_id = ${a.id} LIMIT 1`);
      // Car pools (P2.5): the member drives, the manager has a seat.
      await tx.execute(sql`
        WITH o AS (INSERT INTO carpool_offers (club_id, activity_id, driver_person_id, direction, seats)
                   SELECT ${a.id}, id, ${member.id}, 'out', 2 FROM activities
                   WHERE club_id = ${a.id} LIMIT 1 RETURNING id)
        INSERT INTO carpool_bookings (club_id, offer_id, passenger_person_id, booked_by_person_id)
        SELECT ${a.id}, id, ${a.manager.id}, ${a.manager.id} FROM o`);
      // Expense claims (P2.5 part B): the member's mileage claim with a line.
      await tx.execute(sql`
        WITH c AS (INSERT INTO expense_claims (club_id, kind, claimant_person_id, group_id,
                     amount_minor, currency)
                   VALUES (${a.id}, 'mileage', ${member.id}, ${group.id}, 1000, 'SEK') RETURNING id)
        INSERT INTO expense_claim_lines (club_id, claim_id, description, quantity,
          unit_amount_minor, amount_minor)
        SELECT ${a.id}, id, 'Fixture', 4, 250, 1000 FROM c`);
      // Facility booking (P3.15): a bookable place with a space and hours, and
      // the member's rental with a confirmed time and its unit.
      await tx.execute(sql`
        WITH l AS (INSERT INTO locations (club_id, name) VALUES (${a.id}, 'Fixture hall') RETURNING id),
        p AS (INSERT INTO booking_places (club_id, location_id, unit_count)
              SELECT ${a.id}, id, 1 FROM l RETURNING id),
        s AS (INSERT INTO booking_spaces (club_id, place_id, name, units)
              SELECT ${a.id}, id, 'Fixture', '{1}' FROM p RETURNING id),
        h AS (INSERT INTO booking_hours (club_id, place_id, weekday, opens, closes)
              SELECT ${a.id}, id, 1, '07:00', '22:00' FROM p),
        r AS (INSERT INTO booking_requests (club_id, place_id, space_id, renter_kind, renter_person_id,
                purpose, status, first_starts_at, last_ends_at)
              SELECT ${a.id}, p.id, s.id, 'person', ${member.id}, 'party', 'approved',
                '2030-05-01T10:00Z', '2030-05-01T12:00Z' FROM p, s RETURNING id),
        b AS (INSERT INTO bookings (club_id, request_id, place_id, space_id, starts_at, ends_at, status)
              SELECT ${a.id}, r.id, p.id, s.id, '2030-05-01T10:00Z', '2030-05-01T12:00Z', 'confirmed'
              FROM r, p, s RETURNING id)
        INSERT INTO booking_occupancies (club_id, booking_id, place_id, unit, during)
        SELECT ${a.id}, b.id, p.id, 1, '[2030-05-01T10:00Z,2030-05-01T12:00Z)' FROM b, p`);
      // Volunteer duties (P2.6): a type, a shift of the group with the member
      // on it and a swap offered, a quota, the settings and unavailability.
      await tx.execute(sql`
        WITH dt AS (INSERT INTO duty_types (club_id, name) VALUES (${a.id}, 'Fixture') RETURNING id),
        se AS (INSERT INTO seasons (club_id, name, starts_on, ends_on)
               VALUES (${a.id}, 'Fixture', '2030-01-01', '2030-12-31') RETURNING id),
        q AS (INSERT INTO duty_quotas (club_id, group_id, season_id, shifts_per_player)
              SELECT ${a.id}, ${group.id}, id, 2 FROM se),
        sh AS (INSERT INTO tasks (club_id, group_id, kind, title, starts_at, ends_at, duty_type_id)
               SELECT ${a.id}, ${group.id}, 'duty_shift', 'Fixture', '2030-05-01T10:00Z',
                 '2030-05-01T12:00Z', id FROM dt RETURNING id),
        asg AS (INSERT INTO task_assignments (club_id, task_id, person_id, counts_for_person_id)
                SELECT ${a.id}, id, ${member.id}, ${member.id} FROM sh RETURNING id)
        INSERT INTO task_swaps (club_id, assignment_id, kind, created_by_person_id)
        SELECT ${a.id}, id, 'offer', ${member.id} FROM asg`);
      await tx.execute(sql`
        INSERT INTO duty_settings (club_id) VALUES (${a.id})`);
      await tx.execute(sql`
        INSERT INTO group_duty_settings (club_id, group_id, visibility)
        VALUES (${a.id}, ${group.id}, 'open')`);
      await tx.execute(sql`
        INSERT INTO duty_unavailability (club_id, person_id, from_date, to_date)
        VALUES (${a.id}, ${member.id}, '2030-07-01', '2030-07-31')`);
      // Plugins (P2.7): an enabled plugin with a secret and state, a grant
      // report, a background check and a request.
      await tx.execute(sql`
        INSERT INTO club_plugins (club_id, plugin_id, enabled) VALUES (${a.id}, 'se.test.fixture', true)`);
      await tx.execute(sql`
        INSERT INTO club_plugin_secrets (club_id, plugin_id, name, value)
        VALUES (${a.id}, 'se.test.fixture', 'apiKey', 'ciphertext')`);
      await tx.execute(sql`
        INSERT INTO plugin_state (club_id, plugin_id, key, value)
        VALUES (${a.id}, 'se.test.fixture', 'k', '1'::jsonb)`);
      await tx.execute(sql`
        INSERT INTO grant_reports (club_id, plugin_id, scheme_key, period_key, period_from, period_to)
        VALUES (${a.id}, 'se.test.fixture', 'lok', '2030-1', '2030-01-01', '2030-06-30')`);
      await tx.execute(sql`
        INSERT INTO background_checks (club_id, person_id, plugin_id, check_type, issuing_country,
          issued_on, verified_on, method)
        VALUES (${a.id}, ${member.id}, 'se.test.fixture', 'extract', 'SE', '2030-01-01', '2030-01-02', 'viewed')`);
      await tx.execute(sql`
        INSERT INTO background_check_requests (club_id, person_id, plugin_id, check_type, status, plugin_reference)
        VALUES (${a.id}, ${member.id}, 'se.test.fixture', 'extract', 'requested', 'ref')`);
      await tx.execute(sql`
        INSERT INTO background_check_club_requirements (club_id, plugin_id, category, check_type, recheck_months)
        VALUES (${a.id}, 'se.test.fixture', 'board', 'extract', 24)`);
      // Programmes (P2.9): a group template with a slot and an item, and a
      // programme for the group.
      await tx.execute(sql`
        WITH tp AS (INSERT INTO programme_templates (club_id, group_id, name, day_count)
                    VALUES (${a.id}, ${group.id}, 'Fixture', 1) RETURNING id),
        sl AS (INSERT INTO programme_template_slots (template_id, club_id, key, label, default_group_id)
               SELECT id, ${a.id}, 'g1', 'Fixture', ${group.id} FROM tp),
        it AS (INSERT INTO programme_template_items (template_id, club_id, kind, day_offset,
                 start_time, end_day_offset, end_time, slot_keys, activity_kind, title, response_mode)
               SELECT id, ${a.id}, 'activity', 0, '09:00', 0, '10:00', '{g1}', 'training',
                 'Fixture', 'none' FROM tp),
        pr AS (INSERT INTO programmes (club_id, title, template_id, first_day, last_day)
               SELECT ${a.id}, 'Fixture', id, '2030-06-01', '2030-06-01' FROM tp RETURNING id)
        INSERT INTO programme_groups (programme_id, club_id, group_id)
        SELECT id, ${a.id}, ${group.id} FROM pr`);
      await tx.execute(sql`
        INSERT INTO agenda_templates (club_id, meeting_kind, name, items)
        VALUES (${a.id}, 'board_meeting', 'Fixture', '[{"title": "Öppnande"}]'::jsonb)`);
      // Bookkeeping (P3.5): the settings, a year with a series, two
      // accounts, an opening balance, a cost centre, a draft with a line and
      // a receipt, the year's adoption and a reopening with a signer.
      await tx.execute(sql`
        WITH st AS (INSERT INTO accounting_settings (club_id, template, lock_rule)
                    VALUES (${a.id}, 'se.sports_club', 'adoption')),
        y AS (INSERT INTO accounting_fiscal_years (club_id, starts_on, ends_on, currency, method)
              VALUES (${a.id}, '2030-01-01', '2030-12-31', 'SEK', 'cash') RETURNING id),
        ac AS (INSERT INTO accounting_accounts (club_id, number, name, kind)
               VALUES (${a.id}, '1930', 'Bank', 'asset'), (${a.id}, '3010', 'Avgifter', 'income')
               RETURNING id, number),
        ob AS (INSERT INTO accounting_opening_balances (club_id, fiscal_year_id, account_id, amount_minor)
               SELECT ${a.id}, y.id, ac.id, 100 FROM y, ac WHERE ac.number = '1930'),
        ob2 AS (INSERT INTO accounting_objects (club_id, dimension, code, name, group_id)
                VALUES (${a.id}, 'cost_centre', 'F1', 'Fixture', ${group.id}) RETURNING id),
        se AS (INSERT INTO accounting_series (club_id, fiscal_year_id, code, name)
               SELECT ${a.id}, id, 'A', 'Fixture' FROM y RETURNING id),
        v AS (INSERT INTO accounting_vouchers (club_id, fiscal_year_id, series_id, date, text)
              SELECT ${a.id}, y.id, se.id, '2030-03-01', 'Fixture' FROM y, se RETURNING id),
        vl AS (INSERT INTO accounting_voucher_lines (club_id, voucher_id, position, account_id,
                 amount_minor, cost_centre_id)
               SELECT ${a.id}, v.id, 1, ac.id, 100, ob2.id FROM v, ac, ob2 WHERE ac.number = '1930'),
        va AS (INSERT INTO accounting_voucher_attachments (club_id, voucher_id, document_id)
               SELECT ${a.id}, v.id, (SELECT id FROM documents WHERE club_id = ${a.id} LIMIT 1) FROM v),
        ad AS (INSERT INTO accounting_year_adoptions (club_id, fiscal_year_id, body, adopted_on)
               SELECT ${a.id}, id, 'annual_meeting', '2031-03-15' FROM y),
        ro AS (INSERT INTO accounting_year_reopenings (club_id, fiscal_year_id, reason,
                 required_signatures, requires_auditor, expires_at)
               SELECT ${a.id}, id, 'Fixture reason', 3, true, now() + interval '30 days' FROM y
               RETURNING id)
        INSERT INTO accounting_year_reopening_signatures (club_id, reopening_id, signer_person_id, role)
        SELECT ${a.id}, id, ${member.id}, 'chair' FROM ro`);
      // Its posted voucher's monthly sums come at the commit (P3.10); a club
      // budget with a version, a line on a category and a paper.
      await tx.execute(sql`
        WITH v AS (INSERT INTO accounting_vouchers (club_id, fiscal_year_id, series_id, date, text)
              SELECT ${a.id}, fiscal_year_id, id, '2030-03-02', 'Posted' FROM accounting_series
              WHERE club_id = ${a.id} LIMIT 1 RETURNING id)
        INSERT INTO accounting_voucher_lines (club_id, voucher_id, position, account_id, amount_minor)
        SELECT ${a.id}, v.id, x.n, (SELECT id FROM accounting_accounts WHERE club_id = ${a.id} LIMIT 1),
          x.amount
        FROM v, (VALUES (1, 100), (2, -100)) AS x (n, amount)`);
      await tx.execute(sql`
        UPDATE accounting_vouchers SET status = 'posted', number = 1, posted_at = now()
        WHERE club_id = ${a.id} AND text = 'Posted'`);
      await tx.execute(sql`
        WITH bs AS (INSERT INTO budget_settings (club_id, adopting_body)
                    VALUES (${a.id}, 'annual_meeting')),
        bc AS (INSERT INTO budget_categories (club_id, kind, names)
               VALUES (${a.id}, 'cost', '{"sv":"F","en":"F","nb":"F"}') RETURNING id),
        bu AS (INSERT INTO budgets (club_id, name, starts_on, ends_on, currency, mode, outcome_from)
               VALUES (${a.id}, 'Fixture', '2030-01-01', '2030-12-31', 'SEK', 'categories', 'modules')
               RETURNING id),
        bv AS (INSERT INTO budget_versions (club_id, budget_id, number)
               SELECT ${a.id}, id, 1 FROM bu RETURNING id),
        bl AS (INSERT INTO budget_lines (club_id, version_id, group_id, category_id, amount_minor)
               SELECT ${a.id}, bv.id, ${group.id}, bc.id, 1000 FROM bv, bc)
        INSERT INTO budget_papers (club_id, budget_version_id, kind, document_id, document_version_id,
          content)
        SELECT ${a.id}, bv.id, 'proposal', dv.document_id, dv.id, '{}'
        FROM bv, (SELECT id, document_id FROM document_versions WHERE club_id = ${a.id} LIMIT 1) dv`);
      // Payments (P3.6): a paid request for the member with its attempt, a
      // refund and the receipt series.
      await tx.execute(sql`
        WITH rq AS (INSERT INTO payment_requests (club_id, purpose, resource_id, person_id,
                      amount_minor, currency, description, status, paid_at)
                    VALUES (${a.id}, 'event_registration', uuidv7(), ${member.id}, 15000, 'SEK',
                      'Fixture', 'paid', now()) RETURNING id),
        rs AS (INSERT INTO payment_receipt_series (club_id, next_number) VALUES (${a.id}, 2)),
        pm AS (INSERT INTO payments (club_id, request_id, provider, method, status, amount_minor,
                 currency, callback_token_hash, paid_at, receipt_number, started_by_person_id)
               SELECT ${a.id}, id, 'dev.laganda.fake-payments', 'fake', 'paid', 15000, 'SEK',
                 repeat('a', 64), now(), 1, ${member.id} FROM rq RETURNING id)
        INSERT INTO payment_refunds (club_id, payment_id, amount_minor, reason)
        SELECT ${a.id}, id, 5000, 'Fixture' FROM pm`);
      // Member fees (P3.7): settings, a plan with an exemption, a payer, a
      // run with an invoice, its line and a payment, the number series.
      await tx.execute(sql`
        WITH fs AS (INSERT INTO fee_settings (club_id, leader_view) VALUES (${a.id}, true)),
        pl AS (INSERT INTO fee_plans (club_id, name, kind, membership_types, period_kind,
                 amount_minor, currency, vat_code, due_days)
               VALUES (${a.id}, 'Fixture', 'membership', '{active}', 'calendar_year', 30000,
                 'SEK', 'se.exempt', 30) RETURNING id),
        ex AS (INSERT INTO fee_exemptions (club_id, person_id, plan_id, reason)
               SELECT ${a.id}, ${member.id}, id, 'Fixture' FROM pl),
        fp AS (INSERT INTO fee_payers (club_id, person_id, payer_person_id)
               VALUES (${a.id}, ${member.id}, ${member.id})),
        sr AS (INSERT INTO fee_invoice_series (club_id, next_number) VALUES (${a.id}, 2)),
        ru AS (INSERT INTO fee_invoice_runs (club_id, name, plan_ids, on_date, grouping,
                 issue_date, invoice_count, total_minor, currency)
               SELECT ${a.id}, 'Fixture', ARRAY[id], '2030-03-01', 'per_payer', '2030-03-01', 1,
                 30000, 'SEK' FROM pl RETURNING id),
        rd AS (INSERT INTO fee_run_drafts (club_id, run_id, position, lines)
               SELECT ${a.id}, id, -1, '[]' FROM ru),
        iv AS (INSERT INTO fee_invoices (club_id, kind, number, run_id, payer_person_id,
                 issue_date, due_date, reference, currency, total_minor, paid_minor, status)
               SELECT ${a.id}, 'invoice', 1, id, ${member.id}, '2030-03-01', '2030-03-31',
                 '1060', 'SEK', 30000, 10000, 'partly_paid' FROM ru RETURNING id),
        li AS (INSERT INTO fee_invoice_lines (club_id, invoice_id, person_id, plan_id,
                 period_start, period_end, description, base_minor, amount_minor, vat_code)
               SELECT ${a.id}, iv.id, ${member.id}, pl.id, '2030-01-01', '2030-12-31', 'Fixture',
                 30000, 30000, 'se.exempt' FROM iv, pl),
        rm AS (INSERT INTO fee_invoice_reminders (club_id, invoice_id, step, sent_on, due_date,
                 balance_minor)
               SELECT ${a.id}, id, 1, '2030-04-10', '2030-04-20', 20000 FROM iv)
        INSERT INTO fee_invoice_payments (club_id, invoice_id, amount_minor, paid_on, source)
        SELECT ${a.id}, id, 10000, '2030-03-15', 'manual' FROM iv`);
      // Paying claims, buying out duties, payers' credits (P3.9): the claim
      // with a receipt in a batch, an account, a share bought out by hand,
      // an overpayment kept and the fixture payment's receipt.
      await tx.execute(sql`
        INSERT INTO expense_settings (club_id, next_batch_number) VALUES (${a.id}, 2)`);
      await tx.execute(sql`
        INSERT INTO expense_payout_accounts (club_id, person_id, kind, number_encrypted,
          holder_encrypted, last_digits, fingerprint)
        VALUES (${a.id}, ${member.id}, 'bankgiro', 'ciphertext', 'ciphertext', '1055',
          repeat('a', 64))`);
      await tx.execute(sql`
        INSERT INTO expense_claim_receipts (club_id, claim_id, document_id)
        SELECT ${a.id}, id, (SELECT id FROM documents WHERE club_id = ${a.id} LIMIT 1)
        FROM expense_claims WHERE club_id = ${a.id} LIMIT 1`);
      await tx.execute(sql`
        WITH b AS (INSERT INTO expense_payout_batches (club_id, number, method, pay_on, currency,
                 total_minor, payment_count)
               VALUES (${a.id}, 1, 'manual', '2030-03-01', 'SEK', 1000, 1) RETURNING id)
        INSERT INTO expense_payout_items (club_id, batch_id, claim_id, person_id, payout_id, amount_minor)
        SELECT ${a.id}, b.id, c.id, ${member.id}, uuidv7(), 1000 FROM b,
          (SELECT id FROM expense_claims WHERE club_id = ${a.id} LIMIT 1) c`);
      await tx.execute(sql`
        INSERT INTO duty_buyouts (club_id, group_id, season_id, counts_for_person_id, shares,
          amount_minor, currency, status, source, paid_on)
        SELECT ${a.id}, ${group.id}, id, ${member.id}, 1, 25000, 'SEK', 'paid', 'manual', '2030-03-01'
        FROM seasons WHERE club_id = ${a.id} LIMIT 1`);
      await tx.execute(sql`
        INSERT INTO payment_receipt_documents (club_id, payment_id, object_key, sha256)
        SELECT ${a.id}, id, 'payments/fixture.pdf', repeat('a', 64) FROM payments
        WHERE club_id = ${a.id} LIMIT 1`);
      await tx.execute(sql`
        INSERT INTO fee_payer_credits (club_id, payer_person_id, source, amount_minor, currency,
          remaining_minor, invoice_id)
        SELECT ${a.id}, ${member.id}, 'overpayment', 100, 'SEK', 100, id FROM fee_invoices
        WHERE club_id = ${a.id} LIMIT 1`);
      // Activity profiles (P3.23): a profile, a tool turned off for it, and a
      // part of the group with a member.
      await tx.execute(sql`
        WITH ap AS (INSERT INTO activity_profiles (club_id, name, content)
               VALUES (${a.id}, 'Fixture', '{}') RETURNING id),
        ts AS (INSERT INTO club_tool_settings (club_id, tool, profile_id, enabled)
               SELECT ${a.id}, 'notes', id, false FROM ap),
        gp AS (INSERT INTO group_parts (club_id, group_id, name, sort_order)
               VALUES (${a.id}, ${group.id}, 'Fixture', 0) RETURNING id)
        INSERT INTO group_part_members (club_id, part_id, membership_id)
        SELECT ${a.id}, gp.id, gm.id FROM gp, group_memberships gm
        WHERE gm.group_id = ${group.id} LIMIT 1`);
      // Repertoire (P3.23 part B): a work with sheet music, played at an activity.
      await tx.execute(sql`
        WITH w AS (INSERT INTO repertoire_works (club_id, group_id, title)
               VALUES (${a.id}, ${group.id}, 'Fixture') RETURNING id),
        wd AS (INSERT INTO repertoire_work_documents (club_id, work_id, document_id)
               SELECT ${a.id}, w.id, d.id FROM w,
                 (SELECT id FROM documents WHERE club_id = ${a.id} LIMIT 1) d)
        INSERT INTO activity_works (club_id, activity_id, work_id, sort_order)
        SELECT ${a.id}, x.id, w.id, 0 FROM w,
          (SELECT id FROM activities WHERE club_id = ${a.id} LIMIT 1) x`);
      // Badges (P3.23 part C): one badge, given to a member.
      await tx.execute(sql`
        WITH b AS (INSERT INTO badges (club_id, name) VALUES (${a.id}, 'Fixture') RETURNING id)
        INSERT INTO badge_awards (club_id, badge_id, person_id, awarded_on)
        SELECT ${a.id}, id, ${member.id}, '2030-01-01' FROM b`);
      // Public club pages (P3.11): the page with a logo, a mark and a contact
      // (the groups' settings come with the page).
      await tx.execute(sql`
        WITH pp AS (INSERT INTO public_pictures (id, club_id, purpose, status, content_type, size,
                 width, height)
               VALUES (uuidv7(), ${a.id}, 'logo', 'ready', 'image/png', 1, 1, 1) RETURNING id),
        pm AS (INSERT INTO public_marks (club_id, item, source_id, shown)
               VALUES (${a.id}, 'groups', ${group.id}, false)),
        pc AS (INSERT INTO public_contacts (club_id, label) VALUES (${a.id}, 'Fixture')),
        cl AS (INSERT INTO club_looks (club_id, variant) VALUES (${a.id}, 'water'))
        INSERT INTO club_public_sites (club_id, logo_picture_id) SELECT ${a.id}, id FROM pp`);
      await tx.execute(sql`SELECT app.ensure_group_public_settings(${a.id})`);
      // A question about personal data (P3.31).
      await tx.execute(sql`
        WITH c AS (INSERT INTO privacy_cases (club_id, kind, asker_kind, asked_by_person_id,
                     subject_person_id, locale, due_at)
                   VALUES (${a.id}, 'question', 'person', ${member.id}, ${member.id}, 'sv', now())
                   RETURNING id)
        INSERT INTO privacy_case_messages (club_id, case_id, from_club, author_person_id, body_sealed)
        SELECT ${a.id}, id, false, ${member.id}, 'x' FROM c`);
      // The training library (P3.13): an exercise with a drawing, in a session.
      await tx.execute(sql`
        WITH ids AS (SELECT uuidv7() AS e, uuidv7() AS ev, uuidv7() AS s, uuidv7() AS sv),
        i AS (INSERT INTO training_items (id, club_id, kind, current_version_id, title, language)
              SELECT e, ${a.id}::uuid, 'exercise', ev, 'Fixture', 'sv' FROM ids
              UNION ALL SELECT s, ${a.id}::uuid, 'session', sv, 'Fixture', 'sv' FROM ids RETURNING id),
        v AS (INSERT INTO training_item_versions (id, club_id, item_id, number, content)
              SELECT ev, ${a.id}::uuid, e, 1, '{}'::jsonb FROM ids
              UNION ALL SELECT sv, ${a.id}::uuid, s, 1, '{}'::jsonb FROM ids RETURNING id),
        p AS (INSERT INTO training_pictures (club_id, content_type, size)
              VALUES (${a.id}, 'image/png', 1) RETURNING id),
        vp AS (INSERT INTO training_version_pictures (club_id, version_id, picture_id, sort_order)
               SELECT ${a.id}, ev, p.id, 0 FROM ids, p)
        INSERT INTO training_session_blocks (club_id, version_id, sort_order, minutes, exercise_version_id)
        SELECT ${a.id}, sv, 0, 10, ev FROM ids`);
      // The guide for new clubs (ADR 0087).
      await tx.execute(sql`INSERT INTO club_setups (club_id) VALUES (${a.id})`);
      // The session as the plan of an activity and of a series.
      await tx.execute(sql`
        WITH v AS (SELECT version_id AS id FROM training_session_blocks WHERE club_id = ${a.id} LIMIT 1),
        ap AS (INSERT INTO activity_training_plans (club_id, activity_id, sort_order, version_id)
               SELECT ${a.id}, x.id, 0, v.id FROM v,
                 (SELECT id FROM activities WHERE club_id = ${a.id} LIMIT 1) x)
        INSERT INTO series_training_plans (club_id, series_id, from_date, sort_order, version_id)
        SELECT ${a.id}, s.id, '2030-01-01', 0, v.id FROM v,
          (SELECT id FROM activity_series WHERE club_id = ${a.id} LIMIT 1) s`);
      // It is shared with other clubs (part C). The version's policy reads the
      // item: a statement of its own.
      const { rows: shared } = await tx.execute<{ item: string; version: string }>(sql`
        INSERT INTO shared_training_items (publisher_club_id, publisher_name, kind, reach,
          current_version_id, licence, title, language)
        VALUES (${a.id}, 'Fixture', 'exercise', 'clubs', uuidv7(), 'cc-by-4.0', 'Fixture', 'sv')
        RETURNING id AS item, current_version_id AS version`);
      await tx.execute(sql`
        INSERT INTO shared_training_versions (id, item_id, number, licence, content, checksum)
        VALUES (${shared[0]!.version}, ${shared[0]!.item}, 1, 'cc-by-4.0', '{}', repeat('a', 64))`);
      await tx.execute(sql`
        INSERT INTO training_publications (club_id, item_id, version_id, shared_item_id,
          shared_version_id)
        SELECT ${a.id}, id, current_version_id, ${shared[0]!.item}, ${shared[0]!.version}
        FROM training_items WHERE club_id = ${a.id} AND kind = 'exercise' LIMIT 1`);
      // Its news (part B), with somebody written about, a picture and a report.
      await tx.execute(sql`
        WITH p AS (INSERT INTO public_posts (id, club_id, kind, title, body)
               VALUES (uuidv7(), ${a.id}, 'news', 'Fixture', 'Fixture') RETURNING id),
        who AS (SELECT person_id FROM club_profiles WHERE club_id = ${a.id} LIMIT 1),
        m AS (INSERT INTO public_post_mentions (club_id, post_id, token, person_id)
              SELECT ${a.id}, p.id, person_id, person_id FROM p, who),
        k AS (INSERT INTO public_pictures (id, club_id, purpose, post_id, content_type, size,
                 recognisable, alt)
              SELECT uuidv7(), ${a.id}, 'post', id, 'image/png', 1, 'picked', 'Fixture' FROM p
              RETURNING id, post_id),
        x AS (INSERT INTO public_picture_people (club_id, picture_id, person_id)
              SELECT ${a.id}, k.id, person_id FROM k, who)
        INSERT INTO public_reports (club_id, post_id, picture_id, reason)
        SELECT ${a.id}, post_id, id, 'other' FROM k`);
      // Match documentation (P3.22): the club's format and formation, a
      // match's record, one event and a player's minutes.
      await tx.execute(sql`
        WITH mf AS (INSERT INTO match_formats (club_id, name, sport, period_kind, period_count,
                 clock_stops, players_on_pitch, pitch)
               VALUES (${a.id}, 'Fixture', 'Fixture', 'set', 3, false, 1, 'plain') RETURNING id),
        mo AS (INSERT INTO match_formations (club_id, format_id, name, positions)
               SELECT ${a.id}, id, 'Fixture', '[]' FROM mf),
        mr AS (INSERT INTO match_records (club_id, activity_id, group_id, format, formation)
               SELECT ${a.id}, id, ${group.id}, '{}', '{}' FROM activities
               WHERE club_id = ${a.id} LIMIT 1 RETURNING id),
        mp AS (INSERT INTO match_people (club_id, match_record_id, person_id)
               SELECT ${a.id}, id, ${member.id} FROM mr RETURNING id),
        me AS (INSERT INTO match_events (id, club_id, match_record_id, tool, type,
                 device_occurred_at, occurred_at, device_id, recorded_by)
               SELECT uuidv7(), ${a.id}, mr.id, 'clock', 'match_finished', now(), now(),
                 uuidv7(), mp.id FROM mr, mp)
        INSERT INTO match_playing_times (club_id, match_record_id, person_id, group_id, played_on,
          seconds, periods, started)
        SELECT ${a.id}, id, ${member.id}, ${group.id}, '2030-01-01', 60, 1, true FROM mr`);
      // The forms a group plays, and the club's note on one's rules (P3.24).
      await tx.execute(sql`
        WITH g AS (INSERT INTO group_match_formats (club_id, group_id, formats)
          VALUES (${a.id}, ${group.id}, '[{"key":"volleyball"}]'))
        INSERT INTO match_rule_notes (club_id, format, text)
        VALUES (${a.id}, 'volleyball', 'Fixture')`);
      // A coach's note at a match (P3.22 part B).
      await tx.execute(sql`
        INSERT INTO match_notes (id, club_id, activity_id, group_id, author_person_id, text, occurred_at)
        SELECT uuidv7(), ${a.id}, id, ${group.id}, ${member.id}, 'Fixture', now() FROM activities
        WHERE club_id = ${a.id} LIMIT 1`);
      // Team cash desks (P3.8): a category, the group's desk, a contribution
      // with a share, a transfer, an entry with a receipt, a reconciliation.
      await tx.execute(sql`
        WITH ca AS (INSERT INTO cash_desk_categories (club_id, kind, names, posting_role, vat_code)
               VALUES (${a.id}, 'cost', '{"sv":"F","en":"F","nb":"F"}', 'cash_desk_costs',
                 'se.exempt') RETURNING id),
        dk AS (INSERT INTO cash_desks (club_id, group_id, name, holding, currency)
               VALUES (${a.id}, ${group.id}, 'Fixture', 'club_account', 'SEK') RETURNING id),
        co AS (INSERT INTO cash_desk_contributions (club_id, desk_id, title, amount_minor, currency,
                 due_date)
               SELECT ${a.id}, id, 'Fixture', 300, 'SEK', '2030-03-01' FROM dk RETURNING id),
        rq AS (INSERT INTO payment_requests (club_id, purpose, resource_id, person_id,
                 amount_minor, currency, description)
               VALUES (${a.id}, 'cash_desk_contribution', uuidv7(), ${member.id}, 300, 'SEK',
                 'Fixture') RETURNING id),
        sh AS (INSERT INTO cash_desk_contribution_shares (club_id, contribution_id, desk_id,
                 person_id, payment_request_id)
               SELECT ${a.id}, co.id, dk.id, ${member.id}, rq.id FROM co, dk, rq),
        tr AS (INSERT INTO cash_desk_transfers (club_id, to_desk_id, amount_minor, currency,
                 transfer_date, text)
               SELECT ${a.id}, id, 100, 'SEK', '2030-03-01', 'Fixture' FROM dk),
        en AS (INSERT INTO cash_desk_entries (club_id, desk_id, number, entry_date, kind,
                 amount_minor, currency, category_id, text, receipt_status)
               SELECT ${a.id}, dk.id, 1, '2030-03-01', 'cost', -100, 'SEK', ca.id, 'Fixture',
                 'attached' FROM dk, ca RETURNING id),
        er AS (INSERT INTO cash_desk_entry_receipts (club_id, entry_id, document_id)
               SELECT ${a.id}, en.id, (SELECT id FROM documents WHERE club_id = ${a.id} LIMIT 1)
               FROM en)
        INSERT INTO cash_desk_reconciliations (club_id, desk_id, through_date, statement_minor,
          desk_balance_minor, difference_minor)
        SELECT ${a.id}, id, '2030-03-31', -100, -100, 0 FROM dk`);
      await tx.execute(sql`
        INSERT INTO club_watch_subscriptions (club_id, source_id)
        VALUES (${a.id}, ${watched[0]!.source})`);
      await tx.execute(sql`
        INSERT INTO club_watch_item_states (club_id, item_id, read_at)
        VALUES (${a.id}, ${watched[0]!.item}, now())`);
      // Automations (P3.18): an installed applet, a run and its message.
      // The version's policy reads the applet: a statement of its own.
      await tx.execute(sql`
        INSERT INTO applets (key, publisher_club_id, status, trigger_key)
        VALUES ('club.fixture.welcome', ${a.id}, 'private', 'member.joined')`);
      await tx.execute(sql`
        WITH av AS (INSERT INTO applet_versions (applet_id, version, manifest, checksum)
               SELECT id, '1.0.0', '{}', repeat('a', 64) FROM applets
               WHERE key = 'club.fixture.welcome' RETURNING id),
        ins AS (INSERT INTO automation_installations (club_id, applet_version_id, trigger_key, name,
                 run_as_person_id)
               SELECT ${a.id}, id, 'member.joined', 'Fixture', ${member.id} FROM av RETURNING id),
        ru AS (INSERT INTO automation_runs (club_id, installation_id, occurrence_key, subject_type,
                 subject_person_id, status)
               SELECT ${a.id}, id, 'fixture', 'person', ${member.id}, 'done' FROM ins RETURNING id)
        INSERT INTO automation_messages (club_id, run_id, step, kind, title, body)
        SELECT ${a.id}, id, 0, 'subject', '{"sv":"Hej"}', '{"sv":"Hej"}' FROM ru`);
      // Collections (P3.20): one of picked groups, one by a rule.
      await tx.execute(sql`
        WITH pk AS (INSERT INTO groups (club_id, name, kind)
               VALUES (${a.id}, 'Fixture picks', 'collection') RETURNING id),
        ru AS (INSERT INTO groups (club_id, name, kind)
               VALUES (${a.id}, 'Fixture rule', 'collection') RETURNING id),
        rl AS (INSERT INTO group_collection_rules (club_id, collection_id, kinds)
               SELECT ${a.id}, id, ARRAY['team'] FROM ru)
        INSERT INTO group_collection_members (club_id, collection_id, group_id)
        SELECT ${a.id}, id, ${group.id} FROM pk`);
    });
    // A message from the operators (P3.26 part C), written by the worker.
    await c.t.db.withSystem("test:fixtures", {}, async (tx) => {
      await tx.execute(sql`
        INSERT INTO platform_messages (kind, audience, all_clubs, texts, created_by_person_id)
        VALUES ('security', 'managers', false, '{}', ${member.id})`);
      await tx.execute(sql`
        INSERT INTO platform_message_clubs (message_id, club_id)
        SELECT id, ${a.id} FROM platform_messages`);
      await tx.execute(sql`
        INSERT INTO platform_message_receipts (message_id, club_id, person_id)
        SELECT id, ${a.id}, ${member.id} FROM platform_messages`);
    });

    const { rows: tables } = await c.t.query<{ table_name: string }>(
      "admin",
      // Partitions (chat messages, P2.1) are reached only through their table.
      `SELECT c.table_name FROM information_schema.columns c
       JOIN pg_class r ON r.relname = c.table_name
       JOIN pg_namespace n ON n.oid = r.relnamespace AND n.nspname = c.table_schema
       WHERE c.table_schema = 'public' AND c.column_name = 'club_id' AND c.is_nullable = 'NO'
         AND NOT r.relispartition
       ORDER BY c.table_name`,
    );
    expect(tables.length).toBeGreaterThanOrEqual(14);
    const outsider = actor((await buildPerson(c.s)).id, b.id);
    const checkedWrites: string[] = [];

    for (const { table_name: table } of tables) {
      const t = sql.raw(table);
      const { rows: present } = await c.t.query<{ n: number }>(
        "admin",
        `SELECT count(*)::int AS n FROM public.${table} WHERE club_id = $1`,
        [a.id],
      );
      expect(present[0]?.n, `fixture row missing in ${table}`).toBeGreaterThan(0);

      await expectTenantIsolation(c.t.db, b.id, (tx) =>
        tx.execute(sql`SELECT * FROM ${t} WHERE club_id = ${a.id}`),
      );
      const updated = await c.t.db
        .withTenant(outsider, (tx) =>
          tx.execute(sql`UPDATE ${t} SET updated_at = now() WHERE club_id = ${a.id}`),
        )
        .catch((error: unknown) => error);
      if (IMMUTABLE.includes(table)) {
        // Published texts, policies and decisions are never updated by the app
        // (P1.8a); the register's sort keys are kept by triggers (#47).
        expect(updated, `update ${table}`).toMatchObject({ code: "42501" });
      } else {
        expect((updated as { rowCount: number }).rowCount, `update ${table}`).toBe(0);
      }
      // Moving one of club B's rows into club A is refused by the policy's WITH CHECK.
      const { rows: own } = await c.t.query<{ n: number }>(
        "admin",
        `SELECT count(*)::int AS n FROM public.${table} WHERE club_id = $1`,
        [b.id],
      );
      if (own[0]!.n > 0) {
        await expect(
          c.t.db.withTenant(outsider, (tx) =>
            tx.execute(sql`UPDATE ${t} SET club_id = ${a.id} WHERE club_id = ${b.id}`),
          ),
          `move into ${table}`,
        ).rejects.toMatchObject({ code: "42501" });
        checkedWrites.push(table);
      }
    }

    // Every club has its roles (P1.15), so club B has rows to move there too.
    expect(checkedWrites).toEqual([
      "club_memberships",
      "club_profiles",
      "club_role_assignments",
      "register_sort_keys",
      "role_permissions",
      "roles",
    ]);
    await expectTenantIsolation(c.t.db, b.id, (tx) =>
      tx.execute(sql`SELECT * FROM clubs WHERE id = ${a.id}`),
    );
  });
});
