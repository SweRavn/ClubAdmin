// SPDX-License-Identifier: AGPL-3.0-only
// Who may switch the app to the test server (S.4, ADR 0086). Operators see
// what they typed, never the person's name or address.
import { z } from "../zod.ts";
import { OperatorReasonSchema } from "./note.ts";

/** An adult in every country the product knows; an unknown birth date is not one. */
export const TEST_SERVER_ADULT_AGE = 18;
/** The right is deleted this many months after it ended. */
export const TEST_SERVER_USER_RETENTION_MONTHS = 12;
/** Tries to give it per operator and hour: a list of addresses cannot be tried out. */
export const TEST_SERVER_USER_TRIES_PER_HOUR = 20;

export const TestServerUserSchema = z
  .object({
    id: z.uuid(),
    /** What the operators call them; typed when it was given. */
    label: z.string(),
    reason: z.string(),
    since: z.iso.datetime(),
    /** The operator who gave it; null when it was given on the server. */
    givenBy: z.string().nullable(),
  })
  .openapi("TestServerUser");
export type TestServerUser = z.infer<typeof TestServerUserSchema>;

export const TestServerUserPageSchema = z
  .object({
    /** The switch is on here (TEST_SERVER_SWITCH): otherwise nobody can use the right. */
    switchedOn: z.boolean(),
    items: z.array(TestServerUserSchema),
    nextCursor: z.uuid().nullable(),
  })
  .openapi("TestServerUserPage");
export type TestServerUserPage = z.infer<typeof TestServerUserPageSchema>;

export const AddTestServerUserSchema = z
  .object({
    /** The address they log in with. */
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    label: z.string().trim().min(1).max(80),
    reason: OperatorReasonSchema,
  })
  .strict()
  .openapi("AddTestServerUser");
export type AddTestServerUserInput = z.infer<typeof AddTestServerUserSchema>;

export const TestServerUserParamsSchema = z.object({ testUserId: z.uuid() });
