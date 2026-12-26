// SPDX-License-Identifier: AGPL-3.0-only
// Appointing an operator without the console (P3.26, ADR 0084): the installer,
// the seed and the tests. The caller has set the actor and holds the
// transaction, where one is wanted.

import { OPERATOR_CAPABILITIES, type OperatorCapability } from "@laganda/shared";

export interface OperatorAppointment {
  /** What the other operators see. */
  label?: string;
  /** All of them unless said otherwise. */
  capabilities?: readonly OperatorCapability[];
  /** A volunteer holds `support` only, after a signed agreement. */
  agreementSignedOn?: string;
}

/** The new row's ID, or null when the person is an operator already. */
export async function appointOperator(
  query: (text: string, values: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>,
  personId: string,
  appointment: OperatorAppointment = {},
): Promise<string | null> {
  const {
    label = null,
    capabilities = OPERATOR_CAPABILITIES,
    agreementSignedOn = null,
  } = appointment;
  const { rows } = await query(
    `INSERT INTO public.platform_operators (person_id, label, volunteer, agreement_signed_on)
     VALUES ($1, $2, $3::date IS NOT NULL, $3::date)
     ON CONFLICT (person_id) WHERE valid_to IS NULL DO NOTHING
     RETURNING id`,
    [personId, label, agreementSignedOn],
  );
  const id = rows[0]?.id;
  if (typeof id !== "string") return null;
  await query(
    `INSERT INTO public.platform_operator_capabilities (person_id, capability)
     SELECT $1, unnest($2::text[])`,
    [personId, [...capabilities]],
  );
  return id;
}
