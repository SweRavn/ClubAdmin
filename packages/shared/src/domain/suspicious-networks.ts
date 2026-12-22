// SPDX-License-Identifier: AGPL-3.0-only
// Address ranges the operators mark as suspicious (S.1 part B): sign-up and
// joining requests from them always meet a challenge.
import { z } from "../zod.ts";

export const SUSPICIOUS_NETWORK_LIMITS = { note: 200, days: 365, entries: 1000 } as const;

/** An address or a range in CIDR notation; the API checks and normalises it. */
export const CreateSuspiciousNetworkSchema = z
  .object({
    network: z
      .string()
      .trim()
      .min(2)
      .max(50)
      .regex(/^[0-9a-fA-F:.]+(\/\d{1,3})?$/),
    /** For the other operators; no personal data. */
    note: z.string().trim().max(SUSPICIOUS_NETWORK_LIMITS.note).default(""),
    /** It ends by itself: addresses change hands. */
    days: z.number().int().min(1).max(SUSPICIOUS_NETWORK_LIMITS.days).default(30),
  })
  .openapi("CreateSuspiciousNetwork");
export type CreateSuspiciousNetworkInput = z.infer<typeof CreateSuspiciousNetworkSchema>;

export const SuspiciousNetworkSchema = z
  .object({
    id: z.uuid(),
    network: z.string(),
    note: z.string(),
    expiresAt: z.iso.datetime(),
    createdAt: z.iso.datetime(),
  })
  .openapi("SuspiciousNetwork");
export type SuspiciousNetwork = z.infer<typeof SuspiciousNetworkSchema>;

export const SuspiciousNetworkPageSchema = z
  .object({ items: z.array(SuspiciousNetworkSchema), nextCursor: z.uuid().nullable() })
  .openapi("SuspiciousNetworkPage");
export type SuspiciousNetworkPage = z.infer<typeof SuspiciousNetworkPageSchema>;

export const SuspiciousNetworkParamsSchema = z.object({ networkId: z.uuid() });
