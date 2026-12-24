// SPDX-License-Identifier: AGPL-3.0-only
// `laganda-ops app-updates <command>`: the parts of
// scripts/publish-app-update.sh that are more than shell.
//   on the signing machine: pack, sign-rollback
//   on the installation (the tools image): state, publish, promote,
//   rollback-plan, rollback, list, waiting, released

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { promisify } from "node:util";
import { gunzip, gzipSync } from "node:zlib";

import { createDatabase } from "@laganda/db";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";
import { z } from "@laganda/shared";

import { type OpsEnv, required } from "../env.ts";
import {
  AppUpdateError,
  type Channel,
  CHANNELS,
  commitId,
  type Platform,
  PLATFORMS,
  PublicationSchema,
  RollbackPlanSchema,
  RollbackSchema,
  runtimeVersion,
  serverVersion,
  StateSchema,
} from "./format.ts";
import { packUpdate, signRollback } from "./pack.ts";
import { Signer } from "./signing.ts";
import { AppUpdateStore, type ListedRelease } from "./store.ts";

export const APP_UPDATES_USAGE = `  app-updates <command>
                    updates of the mobile app; use scripts/publish-app-update.sh`;

/** Two bundles and their images are some 20 MB. */
const MAX_PUBLICATION_BYTES = 400 * 1024 * 1024;

function parse<T extends z.ZodType>(schema: T, value: unknown, what: string): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new AppUpdateError(`${what}: ${issue?.path.join(".") ?? ""} ${issue?.message ?? ""}`);
  }
  return result.data;
}

const json = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

function option(args: readonly string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

function requiredOption(args: readonly string[], name: string): string {
  const value = option(args, name);
  if (!value) throw new AppUpdateError(`${name} is missing`);
  return value;
}

/** The key: a file (APP_UPDATES_KEY_FILE) that may have a passphrase. */
function signer(env: OpsEnv, certificateFile: string): Signer {
  const file = required(env, "APP_UPDATES_KEY_FILE");
  if (!existsSync(file)) throw new AppUpdateError(`no file ${file} (APP_UPDATES_KEY_FILE)`);
  const passphrase = env.get("APP_UPDATES_KEY_PASSPHRASE");
  return new Signer({
    keyPem: readFileSync(file, "utf8"),
    ...(passphrase ? { passphrase } : {}),
    certificatePem: readFileSync(certificateFile, "utf8"),
  });
}

/** What the script gathered for a channel: config.json, runtime-<platform>.json, certificate.pem. */
function channelBuild(env: OpsEnv, dir: string, channel: Channel) {
  const runtimeVersions: Partial<Record<Platform, string>> = {};
  for (const platform of PLATFORMS) {
    const file = join(dir, `runtime-${platform}.json`);
    if (!existsSync(file)) continue;
    runtimeVersions[platform] = parse(
      z.object({ runtimeVersion }),
      json(file),
      file,
    ).runtimeVersion;
  }
  return {
    channel,
    config: json(join(dir, "config.json")) as Record<string, unknown>,
    runtimeVersions,
    signer: signer(env, join(dir, "certificate.pem")),
  };
}

function pack(env: OpsEnv, args: readonly string[]): void {
  const work = requiredOption(args, "--work");
  const { publication, warnings } = packUpdate({
    exportDir: join(work, "export"),
    builds: CHANNELS.filter((c) => existsSync(join(work, c, "config.json"))).map((c) =>
      channelBuild(env, join(work, c), c),
    ),
    state: parse(StateSchema, json(join(work, "state.json")), "the server's answer"),
    activate: parse(z.enum(CHANNELS), requiredOption(args, "--channel"), "--channel"),
    commit: parse(commitId, requiredOption(args, "--commit"), "--commit"),
    message: option(args, "--message") || null,
    needsServer: option(args, "--needs-server")
      ? parse(serverVersion, option(args, "--needs-server"), "--needs-server")
      : null,
    critical: args.includes("--critical"),
  });
  for (const warning of warnings) console.error(`warning: ${warning}`);
  for (const r of publication.releases) {
    console.log(`${r.id}  ${r.channel}  ${r.platform}  runtime ${r.runtimeVersion}`);
  }
  writeFileSync(
    requiredOption(args, "--out"),
    gzipSync(JSON.stringify(parse(PublicationSchema, publication, "the update"))),
  );
}

function store(env: OpsEnv): { store: AppUpdateStore; close: () => Promise<void> } {
  const db = createDatabase({
    url: required(env, "DATABASE_OWNER_URL"),
    max: 1,
    applicationName: "laganda-app-updates",
  });
  const config = objectStorageConfig({
    S3_ENDPOINT: env.get("S3_ENDPOINT"),
    S3_REGION: env.get("S3_REGION"),
    S3_BUCKET_FILES: env.get("S3_BUCKET_UPDATES") ?? "app-updates",
    S3_ACCESS_KEY_ID: env.get("S3_ACCESS_KEY_ID"),
    S3_SECRET_ACCESS_KEY: env.get("S3_SECRET_ACCESS_KEY"),
  });
  if (!config) throw new AppUpdateError("the object storage is not configured (S3_*)");
  const version = env.get("APP_VERSION") ?? "";
  return {
    store: new AppUpdateStore({
      db,
      storage: new ObjectStorage(config),
      serverVersion: serverVersion.safeParse(version).success ? version : null,
    }),
    close: () => db.close(),
  };
}

async function stdin(): Promise<Buffer> {
  return buffer(process.stdin);
}

export function formatReleases(releases: readonly ListedRelease[]): string {
  if (releases.length === 0) return "No app updates have been published.";
  return releases
    .map((r) =>
      [
        r.publishedAt.slice(0, 16).replace("T", " "),
        r.channel.padEnd(10),
        r.platform.padEnd(7),
        (r.status === "active" ? "served" : r.status.replace("_", " ")).padEnd(11),
        r.id,
        `runtime ${r.runtimeVersion.slice(0, 12)}`,
        r.commit.slice(0, 12),
        [
          r.kind === "embedded" ? "(back to the app's own bundle)" : "",
          r.critical ? "critical" : "",
          r.needsServer ? `needs ${r.needsServer}` : "",
          r.message ?? "",
        ]
          .filter(Boolean)
          .join(" "),
      ].join("  "),
    )
    .join("\n");
}

export async function appUpdates(env: OpsEnv, args: readonly string[]): Promise<number> {
  const [command, ...rest] = args;
  if (command === "pack") {
    pack(env, rest);
    return 0;
  }
  if (command === "sign-rollback") {
    const plan = parse(
      RollbackPlanSchema,
      json(requiredOption(rest, "--plan")),
      "the server's answer",
    );
    const rollback = signRollback(plan, {
      signer: signer(env, requiredOption(rest, "--certificate")),
      embedded: rest.includes("--embedded"),
      critical: rest.includes("--critical"),
    });
    writeFileSync(requiredOption(rest, "--out"), JSON.stringify(rollback));
    for (const { release } of rollback.rows) {
      console.log(
        `${release.id}  ${release.channel}  ${release.platform}  ${release.kind === "embedded" ? "the app's own bundle" : "the update before it"}`,
      );
    }
    return 0;
  }

  const channel = () => parse(z.enum(CHANNELS), rest[0], "the channel");
  const { store: updates, close } = store(env);
  try {
    switch (command) {
      case "state":
        console.log(JSON.stringify(await updates.state()));
        return 0;
      case "publish": {
        const data = await promisify(gunzip)(await stdin(), {
          maxOutputLength: MAX_PUBLICATION_BYTES,
        });
        const publication = parse(
          PublicationSchema,
          JSON.parse(data.toString("utf8")),
          "the update",
        );
        const { served } = await updates.publish(publication);
        console.log(
          served
            ? `Published on ${publication.activate}: apps get it at their next check.`
            : `Stored, not served yet: it needs ${publication.needsServer}. Deploy that version, then promote it to ${publication.activate}.`,
        );
        return 0;
      }
      case "promote": {
        const group = rest[1] ? parse(z.uuid(), rest[1], "the publish") : undefined;
        console.log(formatReleases(await updates.promote(channel(), group)));
        return 0;
      }
      case "rollback-plan":
        console.log(JSON.stringify(await updates.rollbackPlan(channel())));
        return 0;
      case "rollback": {
        const rollback = parse(
          RollbackSchema,
          JSON.parse((await stdin()).toString("utf8")),
          "the rollback",
        );
        await updates.rollback(rollback);
        console.log(`Rolled back ${rollback.channel}: apps change at their next start.`);
        return 0;
      }
      case "list":
        console.log(formatReleases(await updates.list()));
        return 0;
      case "waiting": {
        const waiting = await updates.waiting();
        if (waiting.length === 0) return 0;
        console.log(
          `App updates that waited for this version:\n${formatReleases(waiting)}\nServe them with scripts/publish-app-update.sh promote <channel>.`,
        );
        return 0;
      }
      case "released":
        await updates.released({
          channel: channel(),
          platform: parse(z.enum(PLATFORMS), rest[1], "the platform"),
          runtimeVersion: parse(runtimeVersion, rest[2], "the runtime version"),
          commit: parse(commitId, rest[3], "the commit"),
        });
        console.log("Registered.");
        return 0;
      default:
        throw new AppUpdateError(`unknown command "${command ?? ""}"`);
    }
  } finally {
    await close();
  }
}
