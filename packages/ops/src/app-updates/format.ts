// SPDX-License-Identifier: AGPL-3.0-only
// What scripts/publish-app-update.sh sends between the machine that signs an
// update and the installation that serves it (docs/operations/production.md,
// "Publishing app updates"). Everything secret stays on the signing machine.

import { z } from "@laganda/shared";

export const CHANNELS = ["preview", "production"] as const;
export const PLATFORMS = ["android", "ios"] as const;
export type Channel = (typeof CHANNELS)[number];
export type Platform = (typeof PLATFORMS)[number];

const channel = z.enum(CHANNELS);
const platform = z.enum(PLATFORMS);
/** As in migration 0096. */
export const runtimeVersion = z.string().regex(/^[A-Za-z0-9._+()-]{1,128}$/);
export const commitId = z.string().regex(/^[0-9a-f]{40}$/, "a full commit ID");
export const serverVersion = z.string().regex(/^v\d+\.\d+\.\d+$/, "a release tag, vX.Y.Z");
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const message = z.string().max(500);
const time = z.iso.datetime({ offset: false });

/** A signed row of updates.releases. */
export const SignedReleaseSchema = z.object({
  id: z.uuid(),
  channel,
  platform,
  runtimeVersion,
  kind: z.enum(["update", "embedded"]),
  publishedAt: time,
  /** The JSON the app gets, exactly as signed. */
  body: z.string().min(2),
  /** The expo-signature header. */
  signature: z.string().min(2),
  critical: z.boolean(),
});
export type SignedRelease = z.infer<typeof SignedReleaseSchema>;

/** One publish: signed manifests for each channel, and the files they share. */
export const PublicationSchema = z.object({
  format: z.literal(1),
  groupId: z.uuid(),
  commit: commitId,
  message: message.nullable(),
  needsServer: serverVersion.nullable(),
  /** The channel that gets it now; the rows of others wait for a promotion. */
  activate: channel,
  releases: z.array(SignedReleaseSchema.extend({ kind: z.literal("update") })).min(1),
  files: z.record(sha256, z.object({ contentType: z.string().min(1), data: z.base64() })),
});
export type Publication = z.infer<typeof PublicationSchema>;

/** What the installation says before anything is signed. */
export const StateSchema = z.object({
  /** The newest critical update served, per channel, platform and runtime version. */
  critical: z.array(z.object({ channel, platform, runtimeVersion, since: time })),
  builds: z.array(z.object({ channel, platform, runtimeVersion })),
});
export type State = z.infer<typeof StateSchema>;

/** What a rollback of a channel would do; it needs new signatures. */
export const RollbackPlanSchema = z.object({
  channel,
  groupId: z.uuid(),
  rows: z
    .array(
      z.object({
        id: z.uuid(),
        platform,
        runtimeVersion,
        publishedAt: time,
        /** The update served before it; null: the bundle in the app. */
        previous: z.object({ id: z.uuid(), body: z.string() }).nullable(),
      }),
    )
    .min(1),
});
export type RollbackPlan = z.infer<typeof RollbackPlanSchema>;

export const RollbackSchema = z.object({
  format: z.literal(1),
  channel,
  /** The publish that is withdrawn. */
  groupId: z.uuid(),
  rows: z
    .array(
      z.object({
        withdraws: z.uuid(),
        /** The update `release` is a newer copy of. */
        copies: z.uuid().nullable(),
        release: SignedReleaseSchema,
      }),
    )
    .min(1),
});
export type Rollback = z.infer<typeof RollbackSchema>;

/** Expected failures: shown without a stack. */
export class AppUpdateError extends Error {
  override name = "AppUpdateError";
}

/** `extra.update` of a manifest: what our app reads (apps/mobile/src/state/app-update.ts). */
export interface UpdateExtra {
  commit: string;
  /** Apps older than this apply the update when they come to the foreground. */
  criticalSince: string | null;
}
