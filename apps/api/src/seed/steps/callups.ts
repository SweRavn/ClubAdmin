// SPDX-License-Identifier: AGPL-3.0-only
// Demo call-ups across groups (P2.10, docs/seed-data.md): in SVK F2017
// a Minivolley player trains with the team as a permanent guest (no place
// taken); Erik gives the Tuesday series its own call-up (the whole team and
// the guest) and leaves Elsa out of next week's session (not sent yet, so
// silent); the coming match within three days has an ad hoc guest from
// Minivolley, and Alva's call-up to it was taken back after it went out,
// with the reason her guardians see (the match was planned a week ago).

import { sql, type TenantContext } from "@clubadmin/db";

import type { DemoStep } from "../environment.ts";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export const CALLUP_REVOCATION_REASON =
  "Vi är för många till matchen, så Alva får spela nästa. Hon är med på träningen på tisdag!";

export const callUpsDemoStep: DemoStep = {
  name: "callups",
  async run(env, _data, core) {
    const s = env.services;
    const id = (key: string) => {
      const value = core.ids.get(key);
      if (!value) throw new Error(`no id for ${key}`);
      return value;
    };
    const as = (person: string, club: string): TenantContext => ({
      actorKind: "person",
      personId: id(person),
      clubId: id(club),
      requestId: "seed:demo",
    });
    const now = env.clock.now;
    const minivolley = core.generated.get("svk-minivolley") ?? [];
    const f2017 = id("svk-f2017");

    // A permanent guest from Minivolley (the guest role: takes part, no place).
    const guest = minivolley[1];
    if (guest) {
      const role = (await s.clubRoles.groupRoles(as("sara", "svk"))).find((r) => r.guest);
      if (role) {
        await s.memberships.addGroupMember(as("sara", "svk"), f2017, guest, "member", {
          role: { id: role.id, participates: false },
        });
      }
    }

    const coming = (
      await s.activities.groupCalendar(as("erik", "svk"), f2017, {
        from: now.toISOString(),
        to: new Date(now.getTime() + 21 * DAY_MS).toISOString(),
        limit: 500,
      })
    ).items
      .map((v) => v.activity)
      .filter((a) => a.status === "scheduled");

    // The Tuesday series' call-up: the whole team and the guest; Elsa is left
    // out of next week's session (more than three days ahead: silent).
    // (When holidays leave no session next week: the first one more than three days ahead.)
    const fromSeries = (a: (typeof coming)[number], after: number) =>
      a.seriesId !== null && a.kind === "training" && a.startsAt.getTime() > now.getTime() + after;
    const nextWeek =
      coming.find(
        (a) => fromSeries(a, 6 * DAY_MS) && a.startsAt.getTime() < now.getTime() + 13 * DAY_MS,
      ) ?? coming.find((a) => fromSeries(a, 3 * DAY_MS));
    if (nextWeek?.seriesId) {
      const grid = await s.attendance.seriesInvitees(as("erik", "svk"), nextWeek.seriesId, {
        limit: 8,
      });
      await s.attendance.setSeriesInvitees(as("erik", "svk"), nextWeek.seriesId, {
        inviteesOnly: true,
        personIds: grid.people.map((p) => p.personId),
      });
      await s.attendance.setInvitee(as("erik", "svk"), nextWeek.id, id("elsa"), {
        calledUp: false,
      });
    }

    // The coming match within three days: an ad hoc guest, and Alva's
    // call-up taken back after it went out (20 minutes on: past the grace).
    const match = coming.find(
      (a) =>
        a.kind === "match" &&
        a.seriesId === null &&
        a.startsAt.getTime() < now.getTime() + 3 * DAY_MS - HOUR_MS,
    );
    const adHoc = minivolley[2];
    if (match && adHoc) {
      // Planned a week ago: its call-up went out 72 hours before the start.
      await env.db.withSystem("seed:callups", { clubId: id("svk") }, (tx) =>
        tx.execute(sql`
          UPDATE public.activities SET created_at = now() - interval '7 days'
          WHERE id = ${match.id}::uuid`),
      );
      const view = await s.attendance.invitees(as("erik", "svk"), match.id, {});
      const team = view.candidates.map((c) => c.personId);
      await s.attendance.setInvitees(as("erik", "svk"), match.id, {
        inviteesOnly: true,
        personIds: [...team, adHoc],
      });
      await s.attendance.setInvitee(as("erik", "svk"), match.id, id("alva"), {
        calledUp: false,
        revocationReason: CALLUP_REVOCATION_REASON,
      });
    }
  },
};
