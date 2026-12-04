// SPDX-License-Identifier: AGPL-3.0-only
// Profile pictures (P3.3, ADR 0061): a common picture on the person and,
// optionally, a club's own picture. Uploaded straight to object storage,
// then checked, scanned and resized by the worker; shown through the person
// presenter (PersonSummary.picture).

import { PersonPictureSchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";

/** What can be uploaded (the app converts HEIC to JPEG). */
export const PICTURE_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type PictureContentType = (typeof PICTURE_CONTENT_TYPES)[number];
/** The largest upload: a phone's full-size photo. */
export const PICTURE_MAX_BYTES = 10 * 1024 * 1024;
/** The sizes the worker makes (square, pixels). */
export const PICTURE_SIZES = { small: 64, medium: 192, large: 512 } as const;
export type PictureSize = keyof typeof PICTURE_SIZES;
/**
 * Where a picture's image of one size is stored (`pictures/` is never
 * public). By the picture's ID alone, so merging duplicate people (which
 * moves the rows) leaves the images where they are.
 */
export const pictureObjectKey = (pictureId: string, size: PictureSize): string =>
  `pictures/${pictureId}/${PICTURE_SIZES[size]}.webp`;
/** Where an upload waits for the worker (deleted after processing, or by the bucket's rule). */
export const pictureUploadKey = (pictureId: string): string => `uploads/pictures/${pictureId}`;

/** Why a leader took a picture away (told to the person; no free text). */
export const PICTURE_REMOVAL_REASONS = ["offensive", "not_a_portrait", "shows_others"] as const;
export type PictureRemovalReason = (typeof PICTURE_REMOVAL_REASONS)[number];

/** An upload's state, until it is the picture (or failed). */
export const PICTURE_UPLOAD_STATUSES = ["uploading", "processing", "failed"] as const;

export const PersonPictureParamsSchema = z.object({ personId: z.uuid() });
export const PictureUploadParamsSchema = z.object({ personId: z.uuid(), pictureId: z.uuid() });
/** A leader takes a member's picture away in the club, or in a group they lead. */
export const ClubPersonPictureParamsSchema = z.object({ clubId: z.uuid(), personId: z.uuid() });
export const GroupPersonPictureParamsSchema = z.object({ groupId: z.uuid(), personId: z.uuid() });

/** `clubId`: the club's own picture; absent: the common picture. */
export const PictureScopeQuerySchema = z.object({ clubId: z.uuid().optional() });
export type PictureScopeQuery = z.infer<typeof PictureScopeQuerySchema>;

export const StartPictureUploadSchema = z
  .object({
    /** A club's own picture (the person is a member); absent or null: the common picture. */
    clubId: z.uuid().nullable().optional(),
    contentType: z.enum(PICTURE_CONTENT_TYPES),
    size: z.number().int().min(1).max(PICTURE_MAX_BYTES),
  })
  .openapi("StartPictureUpload");
export type StartPictureUploadInput = z.input<typeof StartPictureUploadSchema>;

export const PictureUploadStartedSchema = z
  .object({
    pictureId: z.uuid(),
    /** PUT the file here with exactly these headers before `uploadExpiresAt`. */
    uploadUrl: z.url(),
    headers: z.record(z.string(), z.string()),
    uploadExpiresAt: z.iso.datetime(),
  })
  .openapi("PictureUploadStarted");
export type PictureUploadStarted = z.infer<typeof PictureUploadStartedSchema>;

export const PictureStateSchema = z
  .object({
    /** The picture in this scope (the club's own, or the common one), if any. */
    picture: PersonPictureSchema.nullable(),
    /** The latest upload not yet shown, or the last one that failed. */
    upload: z
      .object({
        id: z.uuid(),
        status: z.enum(PICTURE_UPLOAD_STATUSES),
        createdAt: z.iso.datetime(),
      })
      .nullable(),
    /** A leader took the common picture away in this club (the person may upload another). */
    hiddenInClub: z.boolean(),
  })
  .openapi("PictureState");
export type PictureState = z.infer<typeof PictureStateSchema>;

export const RemovePictureSchema = z
  .object({ reason: z.enum(PICTURE_REMOVAL_REASONS) })
  .openapi("RemovePicture");
export type RemovePictureInput = z.infer<typeof RemovePictureSchema>;
