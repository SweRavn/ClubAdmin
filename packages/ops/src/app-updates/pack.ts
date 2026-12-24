// SPDX-License-Identifier: AGPL-3.0-only
// On the signing machine: an `expo export` becomes signed manifests, one per
// channel and platform (the same files; the native code and the app's settings
// differ between the channels), and a rollback becomes signed copies or
// directives. Nothing here reaches the installation.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";

import { uuidv7, z } from "@laganda/shared";

import {
  AppUpdateError,
  type Channel,
  type Platform,
  PLATFORMS,
  type Publication,
  type Rollback,
  type RollbackPlan,
  type SignedRelease,
  type State,
  type UpdateExtra,
} from "./format.ts";
import type { Signer } from "./signing.ts";

const platformFiles = z.object({
  bundle: z.string(),
  assets: z.array(z.object({ path: z.string(), ext: z.string().regex(/^[A-Za-z0-9]{1,10}$/) })),
});
/** metadata.json of `expo export`. */
const ExportMetadataSchema = z.object({
  version: z.literal(0),
  bundler: z.literal("metro"),
  fileMetadata: z.object({ android: platformFiles.optional(), ios: platformFiles.optional() }),
});

const CONTENT_TYPES: Record<string, string> = {
  bundle: "application/javascript",
  gif: "image/gif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  json: "application/json",
  otf: "font/otf",
  png: "image/png",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  webp: "image/webp",
  xml: "application/xml",
};

/** What one channel's app is built with, from its settings (publish-app-update.sh). */
export interface ChannelBuild {
  channel: Channel;
  /** `expo config --type public --json` with the channel's settings. */
  config: Record<string, unknown>;
  /** `expo-updates runtimeversion:resolve` per platform. */
  runtimeVersions: Partial<Record<Platform, string>>;
  signer: Signer;
}

export interface PackOptions {
  /** The folder `expo export` wrote. */
  exportDir: string;
  builds: readonly ChannelBuild[];
  state: State;
  activate: Channel;
  commit: string;
  message: string | null;
  needsServer: string | null;
  critical: boolean;
  now?: Date;
}

const sameApp = (
  a: { channel: string; platform: string; runtimeVersion: string },
  b: { channel: string; platform: string; runtimeVersion: string },
) => a.channel === b.channel && a.platform === b.platform && a.runtimeVersion === b.runtimeVersion;

export function packUpdate(options: PackOptions): { publication: Publication; warnings: string[] } {
  const metadataFile = join(options.exportDir, "metadata.json");
  if (!existsSync(metadataFile)) throw new AppUpdateError(`no ${metadataFile}: run expo export`);
  const { fileMetadata } = ExportMetadataSchema.parse(
    JSON.parse(readFileSync(metadataFile, "utf8")),
  );
  const publishedAt = (options.now ?? new Date()).toISOString();
  const files: Publication["files"] = {};
  const warnings: string[] = [];

  const root = resolve(options.exportDir) + sep;
  const addFile = (path: string, ext: string, launch: boolean) => {
    const full = resolve(options.exportDir, path);
    if (!full.startsWith(root)) throw new AppUpdateError(`${path} is outside the export`);
    const data = readFileSync(full);
    const digest = createHash("sha256").update(data).digest();
    const name = digest.toString("hex");
    const contentType = CONTENT_TYPES[ext] ?? "application/octet-stream";
    files[name] ??= { contentType, data: data.toString("base64") };
    return {
      name,
      asset: {
        hash: digest.toString("base64url"),
        // The key the native build gives the same file, so that the app does
        // not fetch what it was installed with.
        key: createHash("md5").update(data).digest("hex"),
        contentType,
        ...(launch ? {} : { fileExtension: `.${ext}` }),
      },
    };
  };

  const releases: Publication["releases"] = [];
  for (const build of options.builds) {
    const base = updatesOrigin(build);
    for (const platform of PLATFORMS) {
      const exported = fileMetadata[platform];
      const runtimeVersion = build.runtimeVersions[platform];
      if (!exported || !runtimeVersion) continue;
      const app = { channel: build.channel, platform, runtimeVersion };
      const url = (name: string) => `${base}/assets/${name}`;
      const launch = addFile(exported.bundle, "bundle", true);
      const extra: UpdateExtra = {
        commit: options.commit,
        criticalSince: options.critical
          ? publishedAt
          : (options.state.critical.find((c) => sameApp(c, app))?.since ?? null),
      };
      const id = uuidv7();
      const body = JSON.stringify({
        id,
        createdAt: publishedAt,
        runtimeVersion,
        launchAsset: { ...launch.asset, url: url(launch.name) },
        assets: exported.assets.map(({ path, ext }) => {
          const file = addFile(path, ext, false);
          return { ...file.asset, url: url(file.name) };
        }),
        metadata: {},
        extra: { expoClient: publicConfig(build.config), update: extra },
      });
      releases.push({
        id,
        ...app,
        kind: "update",
        publishedAt,
        body,
        signature: build.signer.sign(body),
        critical: options.critical,
      });
      if (!options.state.builds.some((b) => sameApp(b, app))) {
        warnings.push(
          `no ${build.channel} build for ${platform} with runtime version ${runtimeVersion} has been registered: no installed app gets this update there (a change of native code needs a new build; register one with "publish-app-update.sh released")`,
        );
      }
    }
  }
  if (!releases.some((r) => r.channel === options.activate)) {
    throw new AppUpdateError(`nothing was made for ${options.activate}`);
  }
  return {
    publication: {
      format: 1,
      groupId: uuidv7(),
      commit: options.commit,
      message: options.message,
      needsServer: options.needsServer,
      activate: options.activate,
      releases,
      files,
    },
    warnings,
  };
}

/** The configuration as the app reads it, without paths of the signing machine. */
function publicConfig(config: Record<string, unknown>): Record<string, unknown> {
  const { _internal: _, ...rest } = config;
  for (const platform of PLATFORMS) {
    if (!rest[platform]) continue;
    const { googleServicesFile: _file, ...settings } = rest[platform] as Record<string, unknown>;
    rest[platform] = settings;
  }
  return rest;
}

/** The update server the channel's app asks, from its own configuration. */
function updatesOrigin(build: ChannelBuild): string {
  const updates = build.config.updates as { url?: unknown; enabled?: unknown } | undefined;
  if (typeof updates?.url !== "string" || updates.enabled !== true) {
    throw new AppUpdateError(
      `the ${build.channel} app is built without updates (EXPO_UPDATES_URL and EXPO_UPDATES_CERTIFICATE)`,
    );
  }
  return new URL(updates.url).origin;
}

/** Signs a rollback: apps only move forward, so what they return to is made anew. */
export function signRollback(
  plan: RollbackPlan,
  options: { signer: Signer; embedded: boolean; critical: boolean; now?: Date },
): Rollback {
  const now = options.now ?? new Date();
  if (plan.rows.some((row) => new Date(row.publishedAt) >= now)) {
    throw new AppUpdateError("the update is from the future: is this machine's clock right?");
  }
  const publishedAt = now.toISOString();
  return {
    format: 1,
    channel: plan.channel,
    groupId: plan.groupId,
    rows: plan.rows.map((row) => {
      const id = uuidv7();
      const previous = options.embedded ? null : row.previous;
      const body = previous
        ? copyOf(previous.body, id, publishedAt, options.critical)
        : JSON.stringify({ type: "rollBackToEmbedded", parameters: { commitTime: publishedAt } });
      const release: SignedRelease = {
        id,
        channel: plan.channel,
        platform: row.platform,
        runtimeVersion: row.runtimeVersion,
        kind: previous ? "update" : "embedded",
        publishedAt,
        body,
        signature: options.signer.sign(body),
        critical: options.critical && previous !== null,
      };
      return { withdraws: row.id, copies: previous?.id ?? null, release };
    }),
  };
}

function copyOf(body: string, id: string, createdAt: string, critical: boolean): string {
  const manifest = JSON.parse(body) as { extra?: { update?: Partial<UpdateExtra> } };
  const extra = { ...manifest.extra };
  if (critical) extra.update = { ...extra.update, criticalSince: createdAt };
  return JSON.stringify({ ...manifest, id, createdAt, extra });
}
