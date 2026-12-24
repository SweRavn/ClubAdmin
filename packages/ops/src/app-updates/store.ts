// SPDX-License-Identifier: AGPL-3.0-only
// On the installation: the list of app updates (schema `updates`, migration
// 0096) and their files in object storage. Run by the publishing tools as the
// database's owner; the update server (apps/updates) only reads.

import { createHash } from "node:crypto";

import { type Database, sql, type Tx } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import { compareVersions } from "@laganda/shared";

import {
  AppUpdateError,
  type Channel,
  type Platform,
  type Publication,
  type Rollback,
  type RollbackPlan,
  type SignedRelease,
  type State,
} from "./format.ts";

export interface StoreOptions {
  db: Database;
  /** The bucket of the updates' files. */
  storage: ObjectStorage;
  /** The installation's version (APP_VERSION); null when it is not a release. */
  serverVersion: string | null;
}

export interface ListedRelease {
  id: string;
  groupId: string;
  channel: Channel;
  platform: Platform;
  runtimeVersion: string;
  kind: "update" | "embedded";
  status: "prepared" | "withdrawn" | "active" | "rolled_back" | "replaced";
  publishedAt: string;
  critical: boolean;
  commit: string;
  message: string | null;
  needsServer: string | null;
}

type Row = Record<string, unknown>;
const iso = (value: unknown) => new Date(value as string | Date).toISOString();

export class AppUpdateStore {
  private readonly options: StoreOptions;

  constructor(options: StoreOptions) {
    this.options = options;
  }

  /** One publishing command at a time; the actor in the record history. */
  private write<T>(command: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.options.db.withSystem(`app-updates:${command}`, {}, async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('laganda:app-updates'))`);
      return fn(tx);
    });
  }

  private read<T>(command: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.options.db.withSystem(`app-updates:${command}`, {}, fn);
  }

  /** Does this installation run the version an update asks for? */
  private hasVersion(needed: string | null): boolean {
    const { serverVersion } = this.options;
    if (!needed || !serverVersion) return true;
    return compareVersions(serverVersion.slice(1), needed.slice(1)) >= 0;
  }

  async state(): Promise<State> {
    return this.read("state", async (tx) => {
      const served = await tx.execute<Row>(sql`
        SELECT DISTINCT ON (channel, platform, runtime_version)
          channel, platform, runtime_version, kind,
          CASE WHEN kind = 'update' THEN body::jsonb #>> '{extra,update,criticalSince}' END AS since
        FROM updates.releases WHERE status = 'active'
        ORDER BY channel, platform, runtime_version, published_at DESC`);
      const builds = await tx.execute<Row>(
        sql`SELECT channel, platform, runtime_version FROM updates.builds`,
      );
      const app = (r: Row) => ({
        channel: r.channel as Channel,
        platform: r.platform as Platform,
        runtimeVersion: r.runtime_version as string,
      });
      return {
        critical: served.rows
          .filter((r) => r.since)
          .map((r) => ({ ...app(r), since: iso(r.since) })),
        builds: builds.rows.map(app),
      };
    });
  }

  /** Stores the files, then the rows. Returns whether apps get it now. */
  async publish(publication: Publication): Promise<{ served: boolean }> {
    for (const [name, file] of Object.entries(publication.files)) {
      const data = Buffer.from(file.data, "base64");
      if (createHash("sha256").update(data).digest("hex") !== name) {
        throw new AppUpdateError(`the file ${name} is damaged`);
      }
      // Named by its content: the same name is the same file.
      await this.options.storage.putObject(`assets/${name}`, data, file.contentType);
    }
    const ready = this.hasVersion(publication.needsServer);
    await this.write("publish", async (tx) => {
      for (const release of publication.releases) {
        const active = ready && release.channel === publication.activate;
        if (release.channel === publication.activate) await refuseOlder(tx, release);
        await insert(tx, release, {
          groupId: publication.groupId,
          status: active ? "active" : "prepared",
          commit: publication.commit,
          message: publication.message,
          needsServer: publication.needsServer,
        });
      }
    });
    return { served: ready };
  }

  /** Serves the newest prepared publish (or the given one) on a channel. */
  async promote(channel: Channel, groupId?: string): Promise<ListedRelease[]> {
    return this.write("promote", async (tx) => {
      const { rows } = await tx.execute<Row>(sql`
        SELECT * FROM updates.releases
        WHERE channel = ${channel} AND status = 'prepared' AND group_id = ${
          groupId ??
          sql`(SELECT group_id FROM updates.releases
               WHERE channel = ${channel} AND status = 'prepared'
                 AND published_at > coalesce((SELECT max(published_at) FROM updates.releases
                   WHERE channel = ${channel} AND status NOT IN ('prepared', 'withdrawn')), '-infinity')
               ORDER BY published_at DESC LIMIT 1)`
        }
        ORDER BY platform`);
      const releases = rows.map(listed);
      if (releases.length === 0) {
        throw new AppUpdateError(
          groupId ? `no update ${groupId} waits for ${channel}` : `no update waits for ${channel}`,
        );
      }
      for (const release of releases) {
        if (!this.hasVersion(release.needsServer)) {
          throw new AppUpdateError(
            `the update needs ${release.needsServer} and this server runs ${this.options.serverVersion}: deploy it first (scripts/deploy.sh ${release.needsServer})`,
          );
        }
        await refuseOlder(tx, release);
        await tx.execute(
          sql`UPDATE updates.releases SET status = 'active' WHERE id = ${release.id}`,
        );
      }
      return releases.map((release) => ({ ...release, status: "active" }));
    });
  }

  async rollbackPlan(channel: Channel): Promise<RollbackPlan> {
    return this.read("rollback-plan", (tx) => rollbackPlan(tx, channel));
  }

  async rollback(rollback: Rollback): Promise<void> {
    await this.write("rollback", async (tx) => {
      const plan = await rollbackPlan(tx, rollback.channel);
      const groupId = rollback.rows[0]!.release.id;
      if (plan.groupId !== rollback.groupId || plan.rows.length !== rollback.rows.length) {
        throw new AppUpdateError("another update was published meanwhile: run the rollback again");
      }
      for (const { withdraws, copies, release } of rollback.rows) {
        const row = plan.rows.find((r) => r.id === withdraws);
        if (!row || release.channel !== rollback.channel || release.platform !== row.platform) {
          throw new AppUpdateError("the rollback is not for the update being served");
        }
        if (
          release.runtimeVersion !== row.runtimeVersion ||
          (copies ?? row.previous?.id) !== row.previous?.id
        ) {
          throw new AppUpdateError("the rollback is not for the update being served");
        }
        await refuseOlder(tx, release);
        const { rows: about } = await tx.execute<Row>(
          sql`SELECT git_commit FROM updates.releases WHERE id = ${copies ?? withdraws}`,
        );
        if (copies) {
          await tx.execute(
            sql`UPDATE updates.releases SET status = 'replaced' WHERE id = ${copies}`,
          );
        }
        await insert(tx, release, {
          groupId,
          status: "active",
          commit: about[0]!.git_commit as string,
          message: `Rollback of ${withdraws}`,
          needsServer: null,
        });
      }
      // Also what it had prepared for another channel: never promote a bad one.
      await tx.execute(sql`
        UPDATE updates.releases
        SET status = CASE status WHEN 'prepared' THEN 'withdrawn' ELSE 'rolled_back' END
        WHERE group_id = ${rollback.groupId}
          AND ((channel = ${rollback.channel} AND status = 'active') OR status = 'prepared')`);
    });
  }

  async list(limit = 40): Promise<ListedRelease[]> {
    return this.read("list", async (tx) => {
      const { rows } = await tx.execute<Row>(
        sql`SELECT * FROM updates.releases ORDER BY published_at DESC, channel, platform LIMIT ${limit}`,
      );
      return rows.map(listed);
    });
  }

  /** Updates held back for a server version that now runs (deploy.sh prints them). */
  async waiting(): Promise<ListedRelease[]> {
    return this.read("waiting", async (tx) => {
      const { rows } = await tx.execute<Row>(sql`
        SELECT r.* FROM updates.releases r
        WHERE r.status = 'prepared' AND r.needs_server IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM updates.releases newer
            WHERE newer.channel = r.channel AND newer.platform = r.platform
              AND newer.runtime_version = r.runtime_version
              AND newer.status = 'active' AND newer.published_at > r.published_at)
        ORDER BY r.published_at, r.channel, r.platform`);
      return rows.map(listed).filter((r) => this.hasVersion(r.needsServer));
    });
  }

  /** Notes that a native build was given out. */
  async released(build: {
    channel: Channel;
    platform: Platform;
    runtimeVersion: string;
    commit: string;
  }): Promise<void> {
    await this.write("released", (tx) =>
      tx.execute(sql`
        INSERT INTO updates.builds (channel, platform, runtime_version, git_commit)
        VALUES (${build.channel}, ${build.platform}, ${build.runtimeVersion}, ${build.commit})
        ON CONFLICT (channel, platform, runtime_version) DO NOTHING`),
    );
  }
}

function listed(row: Row): ListedRelease {
  return {
    id: row.id as string,
    groupId: row.group_id as string,
    channel: row.channel as Channel,
    platform: row.platform as Platform,
    runtimeVersion: row.runtime_version as string,
    kind: row.kind as ListedRelease["kind"],
    status: row.status as ListedRelease["status"],
    publishedAt: iso(row.published_at),
    critical: row.critical as boolean,
    commit: row.git_commit as string,
    message: (row.message as string | null) ?? null,
    needsServer: (row.needs_server as string | null) ?? null,
  };
}

/** Apps ignore an update older than their own: say so instead of serving it. */
async function refuseOlder(
  tx: Tx,
  release: Pick<SignedRelease, "channel" | "platform" | "runtimeVersion" | "publishedAt">,
): Promise<void> {
  const { rows } = await tx.execute<Row>(sql`
    SELECT 1 FROM updates.releases
    WHERE channel = ${release.channel} AND platform = ${release.platform}
      AND runtime_version = ${release.runtimeVersion}
      AND status IN ('active', 'rolled_back', 'replaced')
      AND published_at >= ${release.publishedAt} LIMIT 1`);
  if (rows.length > 0) {
    throw new AppUpdateError(
      `${release.channel} (${release.platform}) has had a newer update than this one: apps would ignore it, publish again`,
    );
  }
}

async function insert(
  tx: Tx,
  release: SignedRelease,
  about: {
    groupId: string;
    status: "prepared" | "active";
    commit: string;
    message: string | null;
    needsServer: string | null;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO updates.releases (id, group_id, channel, platform, runtime_version, kind, status,
      published_at, body, signature, critical, git_commit, message, needs_server)
    VALUES (${release.id}, ${about.groupId}, ${release.channel}, ${release.platform},
      ${release.runtimeVersion}, ${release.kind}, ${about.status}, ${release.publishedAt},
      ${release.body}, ${release.signature}, ${release.critical}, ${about.commit},
      ${about.message}, ${about.needsServer})`);
}

async function rollbackPlan(tx: Tx, channel: Channel): Promise<RollbackPlan> {
  const { rows } = await tx.execute<Row>(sql`
    SELECT r.id, r.group_id, r.platform, r.runtime_version, r.kind, r.published_at,
      p.id AS previous_id, p.kind AS previous_kind, p.body AS previous_body
    FROM updates.releases r
    LEFT JOIN LATERAL (
      SELECT id, kind, body FROM updates.releases
      WHERE channel = r.channel AND platform = r.platform
        AND runtime_version = r.runtime_version
        AND status = 'active' AND published_at < r.published_at
      ORDER BY published_at DESC LIMIT 1
    ) p ON true
    WHERE r.channel = ${channel} AND r.status = 'active' AND r.group_id = (
      SELECT group_id FROM updates.releases
      WHERE channel = ${channel} AND status = 'active'
      ORDER BY published_at DESC LIMIT 1)
    ORDER BY r.platform`);
  const updates = rows.filter((r) => r.kind === "update");
  if (updates.length === 0) {
    throw new AppUpdateError(
      rows.length === 0
        ? `nothing is served on ${channel}`
        : `${channel} is already back on the apps' own bundles`,
    );
  }
  return {
    channel,
    groupId: updates[0]!.group_id as string,
    rows: updates.map((r) => ({
      id: r.id as string,
      platform: r.platform as Platform,
      runtimeVersion: r.runtime_version as string,
      publishedAt: iso(r.published_at),
      previous:
        r.previous_id && r.previous_kind === "update"
          ? { id: r.previous_id as string, body: r.previous_body as string }
          : null,
    })),
  };
}
