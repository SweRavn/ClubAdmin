// SPDX-License-Identifier: AGPL-3.0-only
// The operators' suspicious address ranges (at most a thousand rows, so the
// API reads them all).
import { sql, type Tx } from "@clubadmin/db";

export interface SuspiciousNetworkRow {
  id: string;
  network: string;
  note: string;
  expiresAt: Date;
  createdAt: Date;
}

interface NetworkDb extends Record<string, unknown> {
  id: string;
  network: string;
  note: string;
  expires_at: string;
  created_at: string;
}

const COLUMNS = sql`id, network::text AS network, note, expires_at, created_at`;

const toRow = (row: NetworkDb): SuspiciousNetworkRow => ({
  id: row.id,
  network: row.network,
  note: row.note,
  expiresAt: new Date(row.expires_at),
  createdAt: new Date(row.created_at),
});

export async function page(
  tx: Tx,
  input: { cursor: string | null; limit: number },
): Promise<SuspiciousNetworkRow[]> {
  const { rows } = await tx.execute<NetworkDb>(sql`
    SELECT ${COLUMNS} FROM public.suspicious_networks
    WHERE expires_at > now() AND (${input.cursor}::uuid IS NULL OR id > ${input.cursor}::uuid)
    ORDER BY id LIMIT ${input.limit}`);
  return rows.map(toRow);
}

export async function activeNetworks(tx: Tx): Promise<string[]> {
  const { rows } = await tx.execute<{ network: string }>(sql`
    SELECT network::text AS network FROM public.suspicious_networks WHERE expires_at > now()`);
  return rows.map((row) => row.network);
}

export async function count(tx: Tx): Promise<number> {
  const { rows } = await tx.execute<{ count: number }>(
    sql`SELECT count(*)::int AS count FROM public.suspicious_networks`,
  );
  return rows[0]?.count ?? 0;
}

export async function insert(
  tx: Tx,
  input: { network: string; note: string; days: number },
): Promise<SuspiciousNetworkRow> {
  const { rows } = await tx.execute<NetworkDb>(sql`
    INSERT INTO public.suspicious_networks (network, note, expires_at)
    VALUES (network(${input.network}::inet), ${input.note}, now() + make_interval(days => ${input.days}))
    RETURNING ${COLUMNS}`);
  return toRow(rows[0]!);
}

export async function remove(tx: Tx, id: string): Promise<boolean> {
  const { rowCount } = await tx.execute(
    sql`DELETE FROM public.suspicious_networks WHERE id = ${id}::uuid`,
  );
  return (rowCount ?? 0) > 0;
}

export async function removeExpired(tx: Tx): Promise<void> {
  await tx.execute(sql`DELETE FROM public.suspicious_networks WHERE expires_at <= now()`);
}
