// SPDX-License-Identifier: AGPL-3.0-only
// The guide a new club's administrators are taken through (ADR 0087). It has
// no settings of its own: each step shows forms and links that exist
// elsewhere, and the API remembers only which steps the club has been through.

import { z } from "../zod.ts";

/** In the order the guide takes them. */
export const CLUB_SETUP_STEPS = [
  "language",
  "activity",
  "year",
  "groups",
  "organisation",
  "tools",
  "invite",
  "help",
] as const;
export type ClubSetupStep = (typeof CLUB_SETUP_STEPS)[number];

export const CLUB_SETUP_STATES = ["open", "finished", "dismissed"] as const;

export const ClubSetupSchema = z
  .object({
    /** none: a club made before the guide, whose administrators have not opened it. */
    state: z.enum(["none", ...CLUB_SETUP_STATES]),
    /** The steps gone through, in the guide's order. */
    done: z.array(z.enum(CLUB_SETUP_STEPS)),
  })
  .openapi("ClubSetup");
export type ClubSetup = z.infer<typeof ClubSetupSchema>;

export const UpdateClubSetupSchema = z
  .object({
    /** A step that the club is through with. */
    done: z.enum(CLUB_SETUP_STEPS),
    /** "finished" or "dismissed": the club page stops asking; "open": it asks again. */
    state: z.enum(CLUB_SETUP_STATES),
  })
  .partial()
  .strict()
  .refine((body) => body.done !== undefined || body.state !== undefined, "nothing to change")
  .openapi("UpdateClubSetupRequest");
export type UpdateClubSetupInput = z.input<typeof UpdateClubSetupSchema>;
