// SPDX-License-Identifier: AGPL-3.0-only
// Responses of the identity endpoints (/api/v1/me, /api/v1/dev/personas).

import { CLUB_ROLES } from "../domain/core.ts";
import { isTimeZone } from "../domain/schemas.ts";
import { z } from "../zod.ts";
import { SessionMetadataSchema } from "./sessions.ts";

/**
 * A person as the viewer may see them. Produced only by the PersonPresenter
 * (apps/api/src/modules/authorization/presenters, ADR 0022): people the
 * viewer may not see are left out of lists entirely.
 */
/**
 * A person's profile picture (P3.3, ADR 0061): square WebP images of 64, 192
 * and 512 pixels behind short-lived links. `id` changes with every new
 * picture: clients cache the images by it, not by the links (which are
 * signed again each day).
 */
export const PersonPictureSchema = z
  .object({
    id: z.uuid(),
    /** 64 px: list rows. */
    small: z.url(),
    /** 192 px: headers and cards. */
    medium: z.url(),
    /** 512 px: the profile. */
    large: z.url(),
  })
  .openapi("PersonPicture");
export type PersonPicture = z.infer<typeof PersonPictureSchema>;

export const PersonSummarySchema = z
  .object({
    id: z.uuid(),
    displayName: z.string(),
    givenName: z.string(),
    familyName: z.string(),
    /** Protected identity: show the crossed-camera icon; do not photograph, film, publish or share. */
    protected: z.boolean(),
    /**
     * The picture shown in this context (P3.3): the club's own, else the
     * common one; null: none (or not shown to this viewer), show the
     * generated avatar (avatarFor). Absent from older servers.
     */
    picture: PersonPictureSchema.nullable().optional(),
  })
  .openapi("PersonSummary");
export type PersonSummary = z.infer<typeof PersonSummarySchema>;

/** Languages of the user interface (catalogues in packages/i18n). */
export const UI_LOCALES = ["sv", "en", "nb"] as const;
export type UiLocale = (typeof UI_LOCALES)[number];
export const THEMES = ["light", "dark", "system"] as const;

/** Account preferences; null means "not set" (club default, then the browser). */
export const PreferencesSchema = z
  .object({
    locale: z.enum(UI_LOCALES).nullable(),
    timeZone: z.string().max(64).refine(isTimeZone, "unknown time zone").nullable(),
    theme: z.enum(THEMES).nullable(),
    /** The product's own colours in every club too (P3.32). Absent from older servers. */
    sameColours: z.boolean().optional(),
  })
  .openapi("Preferences");
export type Preferences = z.infer<typeof PreferencesSchema>;

export const UpdatePreferencesSchema = PreferencesSchema.partial()
  .strict()
  .openapi("UpdatePreferences");
export type UpdatePreferencesInput = z.infer<typeof UpdatePreferencesSchema>;

export const MeResponseSchema = z
  .object({
    personId: z.uuid(),
    accountId: z.uuid().nullable(),
    mfa: z.boolean(),
    authTime: z.iso.datetime().nullable(),
    person: PersonSummarySchema,
    /** The logged-in person's account preferences (all null without an account). */
    preferences: PreferencesSchema,
    /** The account is to be deleted then (P1.8b; cancel with DELETE /me/account/deletion). */
    pendingDeletion: z.object({ scheduledFor: z.iso.datetime() }).nullable().optional(),
    /** Runs this installation: the app shows the way to the operator console (P3.26). */
    operator: z.boolean().optional(),
    /** May switch the app to the test server (S.4, ADR 0086): the app shows the row in its settings. */
    testServer: z.boolean().optional(),
  })
  .openapi("Me");
export type MeResponse = z.infer<typeof MeResponseSchema>;

export const SecurityResponseSchema = z
  .object({ mfa: z.literal(true), authTime: z.iso.datetime().nullable() })
  .openapi("Security");

export const SessionListSchema = z
  .object({ sessions: z.array(SessionMetadataSchema.extend({ current: z.boolean() })) })
  .openapi("SessionList");
export type SessionList = z.infer<typeof SessionListSchema>;

export const PersonaSchema = z
  .object({
    person: PersonSummarySchema,
    hasAccount: z.boolean(),
    /** From docs/demodata/personas.json (what the persona tests); null for others. */
    description: z.string().nullable(),
    tags: z.array(z.string()),
    clubs: z.array(
      z.object({ clubId: z.uuid(), clubName: z.string(), roles: z.array(z.enum(CLUB_ROLES)) }),
    ),
  })
  .openapi("Persona");
export const PersonaListSchema = z
  .object({ personas: z.array(PersonaSchema) })
  .openapi("PersonaList");
export type PersonaList = z.infer<typeof PersonaListSchema>;

/** POST /dev/tokens (DEV_AUTH only): log the mobile app in as a persona. */
export const DevTokenRequestSchema = z
  .object({ personId: z.uuid(), mfa: z.boolean().default(false) })
  .openapi("DevTokenRequest");
export const DevTokenResponseSchema = z
  .object({
    accessToken: z.string(),
    /** Development tokens carry everything in the access token; there is no ID token. */
    idToken: z.null(),
    /** When the access token expires; the app asks for a new one (there is no refresh token). */
    expiresAt: z.iso.datetime(),
    /** The session (`sid`) the token belongs to. */
    sessionId: z.string(),
  })
  .openapi("DevTokenResponse");
export type DevTokenRequest = z.infer<typeof DevTokenRequestSchema>;
export type DevTokenResponse = z.infer<typeof DevTokenResponseSchema>;

/** Header carrying a "give own login" invitation token through sign-up (ADR 0020). */
export const ACCOUNT_INVITATION_HEADER = "x-laganda-invitation";
/** Header carrying the ID token issued together with the access token (ADR 0024). */
export const ID_TOKEN_HEADER = "x-id-token";
