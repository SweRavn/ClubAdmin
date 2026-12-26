// SPDX-License-Identifier: AGPL-3.0-only
// How a profile is referred to; on its own, since the groups' schemas need it.
import { z } from "../zod.ts";

export const profileKey = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/);

/** Which profile: a shipped one's key or a club's own by ID. */
export const ProfileReferenceSchema = z
  .union([z.object({ key: profileKey }).strict(), z.object({ id: z.uuid() }).strict()])
  .openapi("ProfileReference");
export type ProfileReference = z.infer<typeof ProfileReferenceSchema>;
