// SPDX-License-Identifier: AGPL-3.0-only
// The operator console's numbers (P3.26): stored by the worker, so that a page
// never counts members, files or runs. Counts per club and per applet; no
// person is in them.

import { sql } from "drizzle-orm";

import type { Database } from "./database.ts";

/** How far back an applet's runs are counted. */
const RUN_DAYS = 7;

/** Every club's members, managers and storage, and the applets' use: once a night. */
export async function refreshConsoleNumbers(db: Database): Promise<{ clubs: number }> {
  const job = "ops:console_numbers";
  const { rows: clubs } = await db.withSystem(job, {}, (tx) =>
    tx.execute<{ id: string }>(sql`SELECT id FROM public.clubs ORDER BY id`),
  );
  const applets = new Map<
    string,
    { clubs: number; paused: number; runs: number; failed: number }
  >();
  for (const { id: clubId } of clubs) {
    const { rows } = await db.withSystem(job, { clubId }, async (tx) => {
      await tx.execute(sql`
        INSERT INTO ops.club_stats (club_id, measured_at, members, managers, storage_bytes)
        SELECT ${clubId}::uuid, now(),
          (SELECT count(*) FROM public.club_memberships
           WHERE club_id = ${clubId}::uuid AND valid_to IS NULL),
          (SELECT count(*) FROM public.club_role_assignments
           WHERE club_id = ${clubId}::uuid AND role = 'club_manager' AND valid_to IS NULL),
          (SELECT coalesce(sum(size), 0) FROM public.document_versions
           WHERE club_id = ${clubId}::uuid AND object_deleted_at IS NULL)
        ON CONFLICT (club_id) DO UPDATE SET measured_at = excluded.measured_at,
          members = excluded.members, managers = excluded.managers,
          storage_bytes = excluded.storage_bytes`);
      return tx.execute<{ id: string; paused: boolean; runs: number; failed: number }>(sql`
        SELECT v.applet_id AS id, bool_and(NOT i.enabled) AS paused,
          coalesce(sum(r.runs), 0)::int AS runs, coalesce(sum(r.failed), 0)::int AS failed
        FROM public.automation_installations i
        JOIN public.applet_versions v ON v.id = i.applet_version_id
        LEFT JOIN (SELECT installation_id, count(*) AS runs,
                     count(*) FILTER (WHERE status = 'failed') AS failed
                   FROM public.automation_runs
                   WHERE club_id = ${clubId}::uuid
                     AND created_at > now() - make_interval(days => ${RUN_DAYS})
                   GROUP BY installation_id) r ON r.installation_id = i.id
        WHERE i.club_id = ${clubId}::uuid GROUP BY v.applet_id`);
    });
    for (const row of rows) {
      const sum = applets.get(row.id) ?? { clubs: 0, paused: 0, runs: 0, failed: 0 };
      sum.clubs += 1;
      sum.paused += row.paused ? 1 : 0;
      sum.runs += row.runs;
      sum.failed += row.failed;
      applets.set(row.id, sum);
    }
  }
  const numbers = JSON.stringify([...applets].map(([applet_id, sum]) => ({ applet_id, ...sum })));
  await db.withSystem(job, {}, async (tx) => {
    // Clubs that are gone, and applets nobody has any longer.
    await tx.execute(sql`
      DELETE FROM ops.club_stats s
      WHERE NOT EXISTS (SELECT 1 FROM public.clubs c WHERE c.id = s.club_id)`);
    await tx.execute(sql`DELETE FROM ops.applet_stats`);
    await tx.execute(sql`
      INSERT INTO ops.applet_stats (applet_id, measured_at, clubs, paused, runs, failed)
      SELECT applet_id, now(), clubs, paused, runs, failed
      FROM jsonb_to_recordset(${numbers}::jsonb)
        AS n(applet_id uuid, clubs int, paused int, runs int, failed int)`);
  });
  return { clubs: clubs.length };
}
