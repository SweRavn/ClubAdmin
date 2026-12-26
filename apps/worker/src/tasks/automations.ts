// SPDX-License-Identifier: AGPL-3.0-only
// Automations (P3.18, ADR 0066), the worker's part: occurrences become runs.
// - The outbox handler maps domain events to the catalogue's triggers, finds
//   the club's enabled installations of that trigger with one indexed lookup
//   (club, trigger), applies their filters and inserts one run per
//   installation and occurrence (a unique key: a retried event never acts
//   twice). Events written by an automation's run never trigger automations
//   (depth 1), and bulk changes (imports) only where the installer said so.
// - An installation for a group (P3.10) takes only what happened in the group
//   or below it.
// - A new role in a group asks the API whether the person lacks a check it
//   needs (`automations:leader_added`), where a club has an automation of it:
//   the rules live with the plugins, in the API process.
// - `automations:timed` (every 15 minutes): date triggers ("N days before or
//   after") and schedules, per club in its time zone, from the date
//   column's index.
// - The runs are carried out by `automations:run` in the API process, which
//   acts through the domain services; the worker wakes it.
// - The run log and the messages' texts are kept 90 days.

import { type Database, type OutboxEvent, type OutboxHandler, sql, type Tx } from "@laganda/db";
import {
  AppletManifestSchema,
  AUTOMATION_DAILY_RUNS,
  AUTOMATION_RUN_RETENTION_DAYS,
  AUTOMATION_TIMED_TRIGGERS,
  type AutomationParameterValues,
  automationValue,
  DOMAIN_EVENTS,
  type DomainEventType,
  localDate,
  watchItemMatches,
  zonedTime,
} from "@laganda/shared";
import type { Task } from "graphile-worker";

import { useClub } from "../notifications/recipients.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
export const RUN_JOB = "automations:run";
export const LEADER_JOB = "automations:leader_added";

/** What happened, about whom, with the IDs and values the variables come from. */
export interface Occurrence {
  clubId: string;
  trigger: string;
  key: string;
  subjectType: string;
  subjectId: string | null;
  subjectPersonId: string | null;
  context: Record<string, string | number>;
  /** Every group it concerns, when there are more than `context.groupId` (P3.10). */
  groupIds?: readonly string[];
  /** When the first step is due (schedules: the chosen time). */
  at?: Date;
  /** A watched item's texts, for the keyword filter (never stored with the run). */
  item?: { title: string; summary: string | null; categories: string[] };
}

type InstallationRow = {
  id: string;
  group_id: string | null;
  /** The occurrence's groups that are the installation's group or below it. */
  within: string[] | null;
  parameters: AutomationParameterValues;
  manifest: unknown;
};

/** Wakes the API's runner (one pending job at a time). */
export async function wakeRunner(tx: Tx): Promise<void> {
  await tx.execute(sql`
    SELECT graphile_worker.add_job(${RUN_JOB}, '{}'::json, job_key := ${RUN_JOB},
      job_key_mode := 'preserve_run_at', max_attempts := 5)`);
}

async function ageOn(tx: Tx, personId: string, today: string): Promise<number | null> {
  const { rows } = await tx.execute<{ age: number }>(sql`
    SELECT extract(year FROM age(${today}::date, birth_date))::int AS age
    FROM public.people WHERE id = ${personId}`);
  return rows[0]?.age ?? null;
}

/**
 * Inserts the occurrence's runs for the club's enabled installations of its
 * trigger whose filters it meets; returns the runs added.
 */
export async function addRuns(tx: Tx, occurrence: Occurrence, now: Date): Promise<number> {
  await useClub(tx, occurrence.clubId);
  const groupIds =
    occurrence.groupIds ??
    (typeof occurrence.context.groupId === "string" ? [occurrence.context.groupId] : []);
  const { rows: installations } = await tx.execute<InstallationRow>(sql`
    SELECT i.id, i.group_id, i.parameters, v.manifest,
      CASE WHEN i.group_id IS NOT NULL THEN (SELECT array_agg(ga.group_id::text)
        FROM public.group_ancestors ga
        WHERE ga.club_id = i.club_id AND ga.ancestor_id = i.group_id
          AND ga.group_id = ANY (${`{${groupIds.join(",")}}`}::uuid[])) END AS within
    FROM public.automation_installations i
    JOIN public.applet_versions v ON v.id = i.applet_version_id
    WHERE i.club_id = ${occurrence.clubId} AND i.trigger_key = ${occurrence.trigger} AND i.enabled`);
  if (installations.length === 0) return 0;
  const { rows: facts } = await tx.execute<{ time_zone: string; today_runs: number }>(sql`
    SELECT c.time_zone,
      (SELECT count(*)::int FROM public.automation_runs r
       WHERE r.club_id = c.id AND r.created_at > ${new Date(now.getTime() - DAY_MS).toISOString()}::timestamptz)
        AS today_runs
    FROM public.clubs c WHERE c.id = ${occurrence.clubId}`);
  const fact = facts[0];
  if (!fact) return 0;
  const today = localDate(now, fact.time_zone);
  let added = 0;
  for (const installation of installations) {
    const parsed = AppletManifestSchema.safeParse(installation.manifest);
    if (!parsed.success) continue;
    const manifest = parsed.data;
    const value = <T>(v: T | { param: string } | undefined) =>
      automationValue(v, manifest, installation.parameters);
    const filters = manifest.trigger;
    const group = value(filters.group);
    // The group it is about: one the filter names, within the group the
    // automation is for (which the filter then usually names too).
    const matching = groupIds.filter(
      (id) =>
        (installation.group_id === null || (installation.within ?? []).includes(id)) &&
        (!group || id === group || group === installation.group_id),
    );
    if ((group || installation.group_id) && matching.length === 0) continue;
    const context = matching[0]
      ? { ...occurrence.context, groupId: matching[0] }
      : occurrence.context;
    const role = value(filters.role);
    if (role && occurrence.context.roleId !== role) continue;
    const source = value(filters.source);
    if (source && occurrence.context.sourceId !== source) continue;
    const keyword: unknown = value(filters.keyword);
    if (
      typeof keyword === "string" &&
      keyword.trim() !== "" &&
      !(occurrence.item && watchItemMatches(occurrence.item, [keyword.trim()]))
    )
      continue;
    const offset = value(filters.offsetDays);
    if (offset !== undefined && occurrence.context.offsetDays !== offset) continue;
    if (
      occurrence.context.offsetBefore !== undefined &&
      occurrence.context.offsetBefore !== (value(filters.offsetBefore) === true ? 1 : 0)
    )
      continue;
    if (
      (filters.ageMin !== undefined || filters.ageMax !== undefined) &&
      occurrence.subjectPersonId
    ) {
      const age = await ageOn(tx, occurrence.subjectPersonId, today);
      if (age === null) continue;
      if (filters.ageMin !== undefined && age < filters.ageMin) continue;
      if (filters.ageMax !== undefined && age > filters.ageMax) continue;
    }
    const overLimit = fact.today_runs + added >= AUTOMATION_DAILY_RUNS;
    const { rowCount } = await tx.execute(sql`
      INSERT INTO public.automation_runs (club_id, installation_id, occurrence_key, subject_type,
        subject_id, subject_person_id, context, status, reason_code, next_step_at)
      VALUES (${occurrence.clubId}, ${installation.id}, ${occurrence.key}, ${occurrence.subjectType},
        ${occurrence.subjectId}, ${occurrence.subjectPersonId}, ${JSON.stringify(context)}::jsonb,
        ${overLimit ? "skipped" : "scheduled"}, ${overLimit ? "daily_limit" : null},
        ${overLimit ? null : (occurrence.at ?? now).toISOString()}::timestamptz)
      ON CONFLICT (installation_id, occurrence_key) DO NOTHING`);
    added += rowCount ?? 0;
  }
  if (added > 0) await wakeRunner(tx);
  return added;
}

/** Installations of this trigger in the club that take bulk changes too. */
async function takesBulk(tx: Tx, clubId: string, trigger: string): Promise<boolean> {
  const { rows } = await tx.execute<{ manifest: unknown }>(sql`
    SELECT v.manifest FROM public.automation_installations i
    JOIN public.applet_versions v ON v.id = i.applet_version_id
    WHERE i.club_id = ${clubId} AND i.trigger_key = ${trigger} AND i.enabled`);
  return rows.some((r) => AppletManifestSchema.safeParse(r.manifest).data?.trigger.includeBulk);
}

/** The occurrences an event stands for (none when it is not one of the catalogue's). */
export async function occurrencesOf(tx: Tx, event: OutboxEvent): Promise<Occurrence[]> {
  const person = (
    clubId: string,
    trigger: string,
    key: string,
    personId: string,
    context = {},
  ) => ({
    clubId,
    trigger,
    key,
    subjectType: "person",
    subjectId: personId,
    subjectPersonId: personId,
    context,
  });
  switch (event.type) {
    case "member.joined": {
      const p = DOMAIN_EVENTS["member.joined"].parse(event.payload);
      return [person(p.clubId, "member.joined", `membership:${p.membershipId}`, p.personId)];
    }
    case "membership.left": {
      const p = DOMAIN_EVENTS["membership.left"].parse(event.payload);
      return [person(p.clubId, "member.left", `left:${event.id}`, p.personId)];
    }
    case "group.member.added": {
      const p = DOMAIN_EVENTS["group.member.added"].parse(event.payload);
      return [
        person(p.clubId, "group.member.added", `group_membership:${p.membershipId}`, p.personId, {
          groupId: p.groupId,
        }),
      ];
    }
    case "role.assigned": {
      const p = DOMAIN_EVENTS["role.assigned"].parse(event.payload);
      return [
        person(p.clubId, "role.assigned", `role_assignment:${p.assignmentId}`, p.personId, {
          roleId: p.roleId,
        }),
      ];
    }
    case "join_request.decided": {
      const p = DOMAIN_EVENTS["join_request.decided"].parse(event.payload);
      await useClub(tx, p.clubId);
      const { rows } = await tx.execute<{ person_id: string }>(sql`
        SELECT person_id FROM public.join_requests
        WHERE id = ${p.joinRequestId} AND status = 'approved'`);
      return rows.map((r) =>
        person(p.clubId, "join_request.approved", `join_request:${p.joinRequestId}`, r.person_id),
      );
    }
    case "guardianship.ward.adult": {
      const p = DOMAIN_EVENTS["guardianship.ward.adult"].parse(event.payload);
      // Once per person and club (a ward with two guardians raises it twice).
      const { rows } = await tx.execute<{ club_id: string }>(sql`
        SELECT club_id FROM public.club_memberships
        WHERE person_id = ${p.wardPersonId} AND valid_to IS NULL AND status = 'active'`);
      return rows.map((r) =>
        person(r.club_id, "person.turned_adult", `adult:${p.wardPersonId}`, p.wardPersonId),
      );
    }
    case "waitlist.offer.sent":
    case "waitlist.admitted": {
      const p = DOMAIN_EVENTS["waitlist.admitted"].parse(event.payload);
      await useClub(tx, p.clubId);
      const { rows } = await tx.execute<{ person_id: string; group_id: string }>(sql`
        SELECT person_id, group_id FROM public.group_waitlist_entries WHERE id = ${p.entryId}`);
      const trigger =
        event.type === "waitlist.admitted" ? "waitlist.admitted" : "waitlist.offer_sent";
      return rows.map((r) =>
        person(p.clubId, trigger, `${trigger}:${p.entryId}:${event.id}`, r.person_id, {
          groupId: r.group_id,
        }),
      );
    }
    case "payment.paid": {
      const p = DOMAIN_EVENTS["payment.paid"].parse(event.payload);
      await useClub(tx, p.clubId);
      const { rows } = await tx.execute<{
        payer: string | null;
        amount: number;
        currency: string;
      }>(sql`
        SELECT r.payer_person_id AS payer, p.amount_minor AS amount, p.currency
        FROM public.payments p JOIN public.payment_requests r ON r.id = p.request_id
        WHERE p.id = ${p.paymentId}`);
      return rows.map((r) => ({
        clubId: p.clubId,
        trigger: "payment.received",
        key: `payment:${p.paymentId}`,
        subjectType: "payment",
        subjectId: p.paymentId,
        subjectPersonId: r.payer,
        context: { amountMinor: r.amount, currency: r.currency },
      }));
    }
    case "cash_desk.contribution_paid": {
      // A team's contribution was paid (P3.8): about the payer when one is
      // chosen, else the person it was for; the group for the filter.
      const p = DOMAIN_EVENTS["cash_desk.contribution_paid"].parse(event.payload);
      await useClub(tx, p.clubId);
      const { rows } = await tx.execute<{ person: string; group_id: string }>(sql`
        SELECT coalesce(r.payer_person_id, s.person_id) AS person, d.group_id
        FROM public.cash_desk_contribution_shares s
        JOIN public.payment_requests r ON r.id = s.payment_request_id
        JOIN public.cash_desks d ON d.id = s.desk_id
        WHERE s.id = ${p.shareId}`);
      return rows.map((r) => ({
        clubId: p.clubId,
        trigger: "cash_desk.contribution_paid",
        key: `cash_desk_share:${p.shareId}:paid`,
        subjectType: "cash_desk_contribution",
        subjectId: p.contributionId,
        subjectPersonId: r.person,
        context: { groupId: r.group_id, contributionId: p.contributionId },
      }));
    }
    case "expense_claim.submitted": {
      const p = DOMAIN_EVENTS["expense_claim.submitted"].parse(event.payload);
      await useClub(tx, p.clubId);
      const { rows } = await tx.execute<{ person: string; amount: number; currency: string }>(sql`
        SELECT claimant_person_id AS person, amount_minor::int AS amount, currency
        FROM public.expense_claims WHERE id = ${p.claimId}`);
      return rows.map((r) => ({
        clubId: p.clubId,
        trigger: "expense_claim.submitted",
        key: `claim:${p.claimId}:${event.id}`,
        subjectType: "claim",
        subjectId: p.claimId,
        subjectPersonId: r.person,
        context: { amountMinor: r.amount, currency: r.currency },
      }));
    }
    case "event.registration.changed": {
      const p = DOMAIN_EVENTS["event.registration.changed"].parse(event.payload);
      await useClub(tx, p.clubId);
      const { rows } = await tx.execute<{ status: string }>(sql`
        SELECT status FROM public.event_registrations WHERE id = ${p.registrationId}`);
      if (rows[0]?.status !== "confirmed") return [];
      return [
        {
          clubId: p.clubId,
          trigger: "event.registration",
          key: `registration:${p.registrationId}`,
          subjectType: "event",
          subjectId: p.eventId,
          subjectPersonId: p.personId,
          context: { eventId: p.eventId },
        },
      ];
    }
    case "activity.changed": {
      const p = DOMAIN_EVENTS["activity.changed"].parse(event.payload);
      if (p.change !== "cancelled") return [];
      await useClub(tx, p.clubId);
      const { rows } = await tx.execute<{ group_ids: string[] | null; starts_at: string }>(sql`
        SELECT (SELECT array_agg(ag.group_id::text ORDER BY ag.group_id)
                FROM public.activity_groups ag WHERE ag.activity_id = a.id) AS group_ids,
          a.starts_at::text AS starts_at
        FROM public.activities a WHERE a.id = ${p.activityId}`);
      return rows.map((r) => ({
        clubId: p.clubId,
        trigger: "activity.cancelled",
        key: `activity_cancelled:${p.activityId}:${event.id}`,
        subjectType: "activity",
        subjectId: p.activityId,
        subjectPersonId: null,
        context: {
          activityId: p.activityId,
          ...(r.group_ids?.[0] ? { groupId: r.group_ids[0] } : {}),
          startsAt: r.starts_at,
        },
        groupIds: r.group_ids ?? [],
      }));
    }
    case "document.published": {
      const p = DOMAIN_EVENTS["document.published"].parse(event.payload);
      return [
        {
          clubId: p.clubId,
          trigger: "document.published",
          key: `document:${p.versionId}`,
          subjectType: "document",
          subjectId: p.documentId,
          subjectPersonId: null,
          context: { documentId: p.documentId },
        },
      ];
    }
    case "document.signature_requested": {
      const p = DOMAIN_EVENTS["document.signature_requested"].parse(event.payload);
      await useClub(tx, p.clubId);
      const { rows } = await tx.execute<{ id: string; person: string; document: string }>(sql`
        SELECT s.id, s.signer_person_id AS person, v.document_id AS document
        FROM public.document_signatures s
        JOIN public.document_versions v ON v.id = s.version_id
        WHERE s.id = ANY (${`{${p.signatureIds.join(",")}}`}::uuid[])`);
      return rows.map((r) => ({
        clubId: p.clubId,
        trigger: "document.signature_requested",
        key: `signature:${r.id}`,
        subjectType: "document",
        subjectId: r.document,
        subjectPersonId: r.person,
        context: { documentId: r.document },
      }));
    }
    case "watch.item.new": {
      // A watched source's new item matching the club's keywords (P3.19):
      // about the club, once per item and installation.
      const p = DOMAIN_EVENTS["watch.item.new"].parse(event.payload);
      const { rows } = await tx.execute<{
        title: string;
        summary: string | null;
        categories: string[];
      }>(sql`
        SELECT title, summary, categories FROM public.watch_items
        WHERE id = ${p.itemId} AND source_id = ${p.sourceId}`);
      const item = rows[0];
      if (!item) return [];
      return [
        {
          clubId: p.clubId,
          trigger: "watch.item",
          key: `watch_item:${p.itemId}`,
          subjectType: "club",
          subjectId: null,
          subjectPersonId: null,
          context: { itemId: p.itemId, sourceId: p.sourceId },
          item,
        },
      ];
    }
    case "group.leader.added_without_check": {
      const p = DOMAIN_EVENTS["group.leader.added_without_check"].parse(event.payload);
      return [
        person(
          p.clubId,
          "group.leader.added_without_check",
          `leader_without_check:${p.membershipId}`,
          p.personId,
          { groupId: p.groupId },
        ),
      ];
    }
    case "background_check.missing_before_season": {
      // Once per leader, whatever number of the club's groups they lead.
      const p = DOMAIN_EVENTS["background_check.missing_before_season"].parse(event.payload);
      const groups = new Map<string, string[]>();
      for (const l of p.leaders)
        groups.set(l.personId, [...(groups.get(l.personId) ?? []), l.groupId]);
      return [...groups].map(([personId, groupIds]) => ({
        ...person(
          p.clubId,
          "background_check.missing_before_season",
          `season_check:${p.seasonId}:${p.days}:${personId}`,
          personId,
          { groupId: groupIds[0]!, offsetDays: p.days, date: p.startsOn },
        ),
        groupIds,
      }));
    }
    case "grant.deadline.upcoming": {
      const p = DOMAIN_EVENTS["grant.deadline.upcoming"].parse(event.payload);
      return [
        {
          clubId: p.clubId,
          trigger: "grant.deadline",
          key: `grant:${p.pluginId}:${p.scheme}:${p.period}:${p.days}`,
          subjectType: "club",
          subjectId: null,
          subjectPersonId: null,
          context: {
            pluginId: p.pluginId,
            scheme: p.scheme,
            offsetDays: p.days,
            date: p.deadline,
          },
        },
      ];
    }
    default:
      return [];
  }
}

const TYPES = [
  "member.joined",
  "membership.left",
  "group.member.added",
  "role.assigned",
  "join_request.decided",
  "guardianship.ward.adult",
  "waitlist.offer.sent",
  "waitlist.admitted",
  "payment.paid",
  "expense_claim.submitted",
  "cash_desk.contribution_paid",
  "event.registration.changed",
  "activity.changed",
  "document.published",
  "document.signature_requested",
  "watch.item.new",
  "group.leader.added_without_check",
  "background_check.missing_before_season",
  "grant.deadline.upcoming",
] as const satisfies readonly DomainEventType[];

/** Asks the API's job about the new role's check, where an automation wants to know (P3.10). */
async function checkNewLeader(tx: Tx, event: OutboxEvent, bulk: boolean): Promise<void> {
  const trigger = "group.leader.added_without_check";
  const p = DOMAIN_EVENTS["group.member.added"].parse(event.payload);
  await useClub(tx, p.clubId);
  if (bulk && !(await takesBulk(tx, p.clubId, trigger))) return;
  await tx.execute(sql`
    SELECT graphile_worker.add_job(${LEADER_JOB},
      json_build_object('clubId', ${p.clubId}::text, 'membershipId', ${p.membershipId}::text),
      job_key := ${`${LEADER_JOB}:${p.membershipId}`}, max_attempts := 5)
    WHERE EXISTS (SELECT 1 FROM public.automation_installations i
      WHERE i.club_id = ${p.clubId} AND i.trigger_key = ${trigger} AND i.enabled)`);
}

export function automationsHandler(now: () => Date = () => new Date()): OutboxHandler {
  return {
    name: "automations",
    types: TYPES,
    async handle(event, tx) {
      // Depth 1: what an automation did never triggers automations.
      if (event.causedBy?.startsWith("automation:")) return;
      const bulk = event.causedBy?.startsWith("bulk:") ?? false;
      for (const occurrence of await occurrencesOf(tx, event)) {
        if (bulk && !(await takesBulk(tx, occurrence.clubId, occurrence.trigger))) continue;
        await addRuns(tx, occurrence, now());
      }
      if (event.type === "group.member.added") await checkNewLeader(tx, event, bulk);
      await tx.execute(sql`SELECT set_config('app.club_id', '', true)`);
    },
  };
}

// --- Dates and schedules (two more date triggers come from the API's daily
// job as events, P3.10: a season's start and a grant's deadline) -----------------------------------------------------

type TimedInstallation = {
  club_id: string;
  trigger_key: string;
  parameters: AutomationParameterValues;
  manifest: unknown;
};

const isoWeekday = (date: string) => {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
};

const addDays = (date: string, days: number) =>
  new Date(new Date(`${date}T12:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);

/** The occurrences of the date triggers and schedules due in a club today. */
async function timedOccurrences(
  tx: Tx,
  clubId: string,
  timeZone: string,
  installations: readonly TimedInstallation[],
  now: Date,
): Promise<Occurrence[]> {
  const today = localDate(now, timeZone);
  const out: Occurrence[] = [];
  const offsets = new Map<string, Set<number>>();
  for (const installation of installations) {
    const manifest = AppletManifestSchema.safeParse(installation.manifest).data;
    if (!manifest) continue;
    const value = <T>(v: T | { param: string } | undefined) =>
      automationValue(v, manifest, installation.parameters);
    if (
      installation.trigger_key === "schedule.weekly" ||
      installation.trigger_key === "schedule.monthly"
    ) {
      const weekly = installation.trigger_key === "schedule.weekly";
      const due = weekly
        ? value(manifest.trigger.weekday) === isoWeekday(today)
        : value(manifest.trigger.dayOfMonth) === Number(today.slice(8, 10));
      if (!due) continue;
      const at = zonedTime(today, value(manifest.trigger.time) ?? "08:00", timeZone) ?? now;
      out.push({
        clubId,
        trigger: installation.trigger_key,
        key: `${installation.trigger_key}:${today}`,
        subjectType: "club",
        subjectId: clubId,
        subjectPersonId: null,
        context: { date: today },
        at,
      });
      continue;
    }
    const days = value(manifest.trigger.offsetDays) ?? 1;
    // Days before the date count as negative (cash_desk.contribution_due).
    const offset = value(manifest.trigger.offsetBefore) === true ? -days : days;
    const set = offsets.get(installation.trigger_key) ?? new Set<number>();
    set.add(offset);
    offsets.set(installation.trigger_key, set);
  }
  for (const offset of offsets.get("invoice.overdue") ?? []) {
    // N days after the due date (the club's own reminders stay as they are).
    const { rows } = await tx.execute<{
      id: string;
      payer: string;
      balance: number;
      currency: string;
      due: string;
    }>(sql`
      SELECT id, payer_person_id AS payer, (total_minor - paid_minor - credited_minor)::int AS balance,
        currency, due_date::text AS due
      FROM public.fee_invoices
      WHERE club_id = ${clubId} AND due_date = ${addDays(today, -offset)}::date
        AND kind = 'invoice' AND status IN ('open', 'partly_paid')`);
    for (const r of rows) {
      out.push({
        clubId,
        trigger: "invoice.overdue",
        key: `invoice:${r.id}:${offset}`,
        subjectType: "invoice",
        subjectId: r.id,
        subjectPersonId: r.payer,
        context: { offsetDays: offset, amountMinor: r.balance, currency: r.currency, date: r.due },
      });
    }
  }
  for (const offset of offsets.get("background_check.expires") ?? []) {
    // The expiry date and the person only, never a result (decision 8).
    const { rows } = await tx.execute<{ id: string; person: string; until: string }>(sql`
      SELECT id, person_id AS person, valid_until::text AS until
      FROM public.background_checks
      WHERE club_id = ${clubId} AND valid_until = ${addDays(today, offset)}::date
        AND superseded_by_id IS NULL AND closed_at IS NULL`);
    for (const r of rows) {
      out.push({
        clubId,
        trigger: "background_check.expires",
        key: `background_check:${r.id}:${offset}`,
        subjectType: "person",
        subjectId: r.person,
        subjectPersonId: r.person,
        context: { offsetDays: offset, date: r.until },
      });
    }
  }
  for (const offset of offsets.get("cash_desk.contribution_due") ?? []) {
    // A team's contribution (P3.8): its unpaid shares, N days before or
    // after the due date (from the open contributions' due date index).
    const { rows } = await tx.execute<{
      id: string;
      contribution: string;
      person: string;
      group_id: string;
      due: string;
    }>(sql`
      SELECT s.id, c.id AS contribution, coalesce(r.payer_person_id, s.person_id) AS person,
        d.group_id, c.due_date::text AS due
      FROM public.cash_desk_contributions c
      JOIN public.cash_desks d ON d.id = c.desk_id
      JOIN public.cash_desk_contribution_shares s ON s.contribution_id = c.id AND s.status = 'open'
      JOIN public.payment_requests r ON r.id = s.payment_request_id
      WHERE c.club_id = ${clubId} AND c.status = 'open'
        AND c.due_date = ${addDays(today, -offset)}::date`);
    for (const r of rows) {
      out.push({
        clubId,
        trigger: "cash_desk.contribution_due",
        key: `cash_desk_share:${r.id}:${offset}`,
        subjectType: "cash_desk_contribution",
        subjectId: r.contribution,
        subjectPersonId: r.person,
        context: {
          offsetDays: Math.abs(offset),
          offsetBefore: offset < 0 ? 1 : 0,
          groupId: r.group_id,
          contributionId: r.contribution,
          date: r.due,
        },
      });
    }
  }
  return out;
}

/** One pass of the timed triggers: each club with timed installations, in its time zone. */
export async function runTimedTriggers(db: Database, now: Date): Promise<number> {
  const clubs = await db.withSystem("automations:timed", {}, async (tx) => {
    const { rows } = await tx.execute<{ club_id: string }>(sql`
      SELECT DISTINCT club_id FROM public.automation_installations
      WHERE enabled AND (trigger_key LIKE 'schedule.%'
        OR trigger_key IN ('invoice.overdue', 'background_check.expires',
          'cash_desk.contribution_due'))`);
    return rows.map((r) => r.club_id);
  });
  let added = 0;
  for (const clubId of clubs) {
    added += await db.withSystem("automations:timed", { clubId }, async (tx) => {
      const { rows: installations } = await tx.execute<TimedInstallation>(sql`
        SELECT i.club_id, i.trigger_key, i.parameters, v.manifest
        FROM public.automation_installations i
        JOIN public.applet_versions v ON v.id = i.applet_version_id
        WHERE i.club_id = ${clubId} AND i.enabled
          AND i.trigger_key = ANY (${`{${AUTOMATION_TIMED_TRIGGERS.join(",")}}`}::text[])`);
      const { rows: clubs } = await tx.execute<{ time_zone: string }>(sql`
        SELECT time_zone FROM public.clubs WHERE id = ${clubId}`);
      if (!clubs[0]) return 0;
      let count = 0;
      for (const occurrence of await timedOccurrences(
        tx,
        clubId,
        clubs[0].time_zone,
        installations,
        now,
      )) {
        count += await addRuns(tx, occurrence, now);
      }
      return count;
    });
  }
  return added;
}

export function automationsTimedTask(db: Database, now?: () => Date): Task {
  return async (_payload, helpers) => {
    const added = await runTimedTriggers(db, now?.() ?? new Date());
    if (added > 0) helpers.logger.info("automation runs from dates and schedules", { added });
  };
}

// --- Retention ---------------------------------------------------------------

/** Deletes finished runs older than the retention period (their messages go with them). */
export async function deleteOldAutomationRuns(db: Database, now: Date): Promise<number> {
  const before = new Date(now.getTime() - AUTOMATION_RUN_RETENTION_DAYS * DAY_MS).toISOString();
  return db.withSystem("automations:retention", {}, async (tx) => {
    const result = await tx.execute(sql`
      DELETE FROM public.automation_runs
      WHERE created_at < ${before}::timestamptz AND status <> 'scheduled'`);
    return result.rowCount ?? 0;
  });
}

export function automationsRetentionTask(db: Database, now?: () => Date): Task {
  return async (_payload, helpers) => {
    const deleted = await deleteOldAutomationRuns(db, now?.() ?? new Date());
    helpers.logger.info("automation run retention", { deleted });
  };
}
