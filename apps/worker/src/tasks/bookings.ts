// SPDX-License-Identifier: AGPL-3.0-only
// Retention of facility bookings (P3.15, ADR 0079, docs/gdpr.md), club by
// club: requests that never became bookings go 12 months after their last
// time, private renters' requests and bookings 24 months after. Groups'
// bookings and blocked times stay: they are the hall's history.

import { type Database, sql } from "@laganda/db";
import { BOOKING_RENTAL_RETENTION_MONTHS, BOOKING_REQUEST_RETENTION_MONTHS } from "@laganda/shared";
import type { Task } from "graphile-worker";

const JOB = "bookings:retention";

export async function deleteOldBookings(
  db: Database,
): Promise<{ requests: number; rentals: number }> {
  const { rows: clubs } = await db.withSystem(JOB, {}, (tx) =>
    tx.execute<{ id: string }>(sql`SELECT id FROM public.clubs`),
  );
  const deleted = { requests: 0, rentals: 0 };
  for (const { id: clubId } of clubs) {
    await db.withSystem(JOB, { clubId }, async (tx) => {
      // Their times and occupancies go with them (ON DELETE CASCADE).
      const rentals = await tx.execute(sql`
        DELETE FROM public.booking_requests
        WHERE club_id = ${clubId} AND renter_kind = 'person'
          AND last_ends_at < now() - make_interval(months => ${BOOKING_RENTAL_RETENTION_MONTHS})`);
      const requests = await tx.execute(sql`
        DELETE FROM public.booking_requests
        WHERE club_id = ${clubId}
          AND last_ends_at < now() - make_interval(months => ${BOOKING_REQUEST_RETENTION_MONTHS})
          AND (status IN ('declined', 'expired') OR (status = 'cancelled' AND decided_at IS NULL))`);
      deleted.rentals += rentals.rowCount ?? 0;
      deleted.requests += requests.rowCount ?? 0;
    });
  }
  return deleted;
}

export function bookingRetentionTask(db: Database): Task {
  return async (_payload, helpers) => {
    helpers.logger.info("old bookings deleted", { ...(await deleteOldBookings(db)) });
  };
}
