// SPDX-License-Identifier: AGPL-3.0-only
// `watches:retention` (daily, P3.19): items read from watched sources are
// deleted a year after they were fetched (the clubs' read and handled marks
// go with them; a forwarded announcement stays), and a feed a club added is
// deleted once no club has followed it for 30 days. The catalogue's sources
// stay. No personal data: items are public news.
import { type Database, sql } from "@clubadmin/db";
import { WATCH_ITEM_RETENTION_DAYS, WATCH_UNFOLLOWED_SOURCE_DAYS } from "@clubadmin/shared";
import type { Task } from "graphile-worker";

export async function deleteOldWatchData(
  db: Database,
  now: Date,
): Promise<{ items: number; sources: number }> {
  const day = 24 * 60 * 60 * 1000;
  const itemsBefore = new Date(now.getTime() - WATCH_ITEM_RETENTION_DAYS * day).toISOString();
  const sourcesBefore = new Date(now.getTime() - WATCH_UNFOLLOWED_SOURCE_DAYS * day).toISOString();
  return db.withSystem("watches:retention", {}, async (tx) => {
    // watch_items_fetched_idx; the club's marks cascade.
    const items = await tx.execute(sql`
      DELETE FROM public.watch_items WHERE fetched_at < ${itemsBefore}::timestamptz`);
    // watch_sources_unfollowed_idx: club-added sources nobody follows. The
    // last unfollow (followers to 0) is the row's last change.
    const sources = await tx.execute(sql`
      DELETE FROM public.watch_sources
      WHERE NOT catalogue AND followers = 0 AND updated_at < ${sourcesBefore}::timestamptz`);
    return { items: items.rowCount ?? 0, sources: sources.rowCount ?? 0 };
  });
}

export function watchesRetentionTask(db: Database, now?: () => Date): Task {
  return async (_payload, helpers) => {
    const deleted = await deleteOldWatchData(db, now?.() ?? new Date());
    helpers.logger.info("watch retention", deleted);
  };
}
