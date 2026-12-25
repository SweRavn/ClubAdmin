// SPDX-License-Identifier: AGPL-3.0-only
// The hosting organisation: at most one row (hosting_organizations_single).
import { sql, type Tx } from "@laganda/db";
import type { HostingLogoContentType, UpdateHostingOrganizationInput } from "@laganda/shared";

export interface HostingRow {
  id: string;
  name: string | null;
  url: string | null;
  text_sv: string | null;
  text_en: string | null;
  text_nb: string | null;
  logo_id: string | null;
  logo_width: number | null;
  logo_height: number | null;
  upload_id: string | null;
  upload_status: "uploading" | "processing" | "failed" | null;
}

const COLUMNS = sql`id, name, url, text_sv, text_en, text_nb, logo_id, logo_width, logo_height,
  upload_id, upload_status`;

export async function find(tx: Tx): Promise<HostingRow | null> {
  const { rows } = await tx.execute<HostingRow & Record<string, unknown>>(
    sql`SELECT ${COLUMNS} FROM public.hosting_organizations LIMIT 1`,
  );
  return rows[0] ?? null;
}

/** The row, made if there is none, locked until the transaction ends. */
export async function lock(tx: Tx): Promise<HostingRow> {
  await tx.execute(
    sql`INSERT INTO public.hosting_organizations DEFAULT VALUES ON CONFLICT DO NOTHING`,
  );
  const { rows } = await tx.execute<HostingRow & Record<string, unknown>>(
    sql`SELECT ${COLUMNS} FROM public.hosting_organizations LIMIT 1 FOR UPDATE`,
  );
  return rows[0]!;
}

export async function update(
  tx: Tx,
  id: string,
  input: UpdateHostingOrganizationInput,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.hosting_organizations
    SET name = ${input.name}, url = ${input.url}, text_sv = ${input.texts.sv},
      text_en = ${input.texts.en}, text_nb = ${input.texts.nb}
    WHERE id = ${id}::uuid`);
}

export async function startUpload(
  tx: Tx,
  id: string,
  upload: { logoId: string; contentType: HostingLogoContentType; size: number },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.hosting_organizations
    SET upload_id = ${upload.logoId}::uuid, upload_status = 'uploading',
      upload_content_type = ${upload.contentType}, upload_size = ${upload.size}
    WHERE id = ${id}::uuid`);
}

export async function markProcessing(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.hosting_organizations SET upload_status = 'processing' WHERE id = ${id}::uuid`);
}

/** Removes the logo and an upload that is not shown yet. */
export async function clearLogo(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.hosting_organizations
    SET logo_id = NULL, logo_width = NULL, logo_height = NULL,
      upload_id = NULL, upload_status = NULL, upload_content_type = NULL, upload_size = NULL
    WHERE id = ${id}::uuid`);
}
