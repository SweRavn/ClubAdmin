// SPDX-License-Identifier: AGPL-3.0-only
// The operator console (P3.26 part B): the clubs' and applets' numbers, which
// the worker counts at night, and a scheduled job that has been given up on
// (the storage could not be reached), to run again or drop at /ops/jobs. What
// runs is written by the worker when it starts. A security message (part C)
// went out two days ago; every club has confirmed it but one (FIL). Karin may
// switch the app to the test server (S.4).

import { refreshConsoleNumbers, sql, type Tx } from "@laganda/db";
import type { PlatformMessageTexts } from "@laganda/shared";

import type { DemoStep } from "../environment.ts";

const SECURITY_MESSAGE: PlatformMessageTexts = {
  sv: {
    title: "Lösenord från en annan tjänst har läckt",
    body: "En annan tjänst har läckt lösenord som några kan ha använt här också.\n\n**Vad ni behöver göra:** Be alla ansvariga i föreningen byta lösenord och slå på tvåstegsverifiering.",
  },
  en: {
    title: "Passwords from another service have leaked",
    body: "Another service has leaked passwords that some may have used here too.\n\n**What you need to do:** Ask everyone who manages the club to change password and turn on two-step verification.",
  },
  nb: {
    title: "Passord fra en annen tjeneste har lekket",
    body: "En annen tjeneste har lekket passord som noen kan ha brukt her også.\n\n**Hva dere må gjøre:** Be alle ansvarlige i klubben bytte passord og slå på totrinnsverifisering.",
  },
};

/** As the worker leaves it two days after it was sent, with everybody's answers. */
async function sentSecurityMessage(tx: Tx, operator: string, unconfirmed: string) {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.platform_messages (kind, audience, all_clubs, texts, status,
      created_by_person_id, sent_by_person_id, sent_at, finished_at, counted_at, created_at)
    VALUES ('security', 'managers', true, ${JSON.stringify(SECURITY_MESSAGE)}::jsonb, 'sent',
      ${operator}::uuid, ${operator}::uuid, now() - interval '2 days', now() - interval '2 days',
      now() - interval '2 days', now() - interval '2 days')
    RETURNING id`);
  const message = sql`${rows[0]!.id}::uuid`;
  const answered = sql`club_id <> ${unconfirmed}::uuid`;
  const at = sql`now() - interval '47 hours'`;
  await tx.execute(sql`
    INSERT INTO public.platform_message_clubs (message_id, club_id, sent_at, needs_confirmation)
    SELECT ${message}, id, now() - interval '2 days', true FROM public.clubs
    WHERE status <> 'archived'`);
  await tx.execute(sql`
    INSERT INTO public.platform_message_receipts (message_id, club_id, person_id, sent_at, read_at, confirmed_at)
    SELECT ${message}, r.club_id, r.person_id, now() - interval '2 days',
      CASE WHEN r.${answered} THEN ${at} END, CASE WHEN r.${answered} THEN ${at} END
    FROM (SELECT DISTINCT r.club_id, r.person_id FROM public.club_role_assignments r
      JOIN public.role_permissions rp ON rp.club_id = r.club_id AND rp.role_id = r.role_id
        AND rp.permission = 'club.roles.manage'
      JOIN public.accounts a ON a.person_id = r.person_id
      WHERE r.valid_to IS NULL) r`);
  await tx.execute(sql`
    UPDATE public.platform_message_clubs c SET recipients = n.people, read_by = n.read,
      confirmed_at = CASE WHEN n.read > 0 THEN ${at} END,
      reminded_at = CASE WHEN n.read = 0 THEN now() - interval '1 day' END
    FROM (SELECT club_id, count(*)::int AS people, count(read_at)::int AS read
      FROM public.platform_message_receipts WHERE message_id = ${message} GROUP BY club_id) n
    WHERE c.message_id = ${message} AND c.club_id = n.club_id`);
  await tx.execute(sql`
    UPDATE public.platform_messages m SET sent_clubs = n.clubs, sent_people = n.people,
      read_people = n.read, confirmed_clubs = n.confirmed, audience_clubs = n.clubs,
      audience_people = n.people, audience_locales = '{sv,en,nb}'
    FROM (SELECT count(*)::int AS clubs, sum(recipients)::int AS people, sum(read_by)::int AS read,
        count(confirmed_at)::int AS confirmed
      FROM public.platform_message_clubs WHERE message_id = ${message}) n
    WHERE m.id = ${message}`);
}

export const operatorConsoleDemoStep: DemoStep = {
  name: "operator console",
  async run(env, _data, core) {
    const operator = core.ids.get("operator");
    const unconfirmed = core.ids.get("fil");
    if (!operator || !unconfirmed) throw new Error("no operator or club for the message");
    await env.db.withSystem("seed:operator-console", {}, (tx) =>
      sentSecurityMessage(tx, operator, unconfirmed),
    );
    // Karin tests in the app against the test server (S.4), when TEST_SERVER_SWITCH is on.
    const tester = core.ids.get("karin");
    if (!tester) throw new Error("no tester");
    await env.admin(
      `INSERT INTO public.test_server_users (person_id, label, reason, given_by_person_id, valid_from)
       VALUES ('${tester}', 'Karin, lagvyn', 'Provar nästa version åt oss', '${operator}',
         now() - interval '3 days')`,
    );
    await refreshConsoleNumbers(env.db);
    // Two statements: the second sees the job the first has added.
    await env.admin(
      "SELECT graphile_worker.add_job('members:purge_imports', '{}', job_key := 'demo:failed')",
    );
    await env.admin(`
      UPDATE graphile_worker._private_jobs
      SET attempts = max_attempts, last_error = 'connect ECONNREFUSED 127.0.0.1:3900', key = NULL,
        run_at = now() - interval '5 hours', updated_at = now() - interval '5 hours'
      WHERE key = 'demo:failed'`);
  },
};
