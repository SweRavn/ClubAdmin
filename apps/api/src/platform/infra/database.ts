// SPDX-License-Identifier: AGPL-3.0-only
// The database, reached only through withTenant/withActor/withSystem
// (@clubadmin/db). Undefined when DATABASE_URL is not set (unit tests).
import {
  type CacheVersions,
  createDatabase,
  type Database,
  invalidateOnCommit,
} from "@clubadmin/db";
import {
  AUTHZ_VERSION_TTL_SECONDS,
  realtimePersonChannel,
  relationshipVersionKey,
} from "@clubadmin/shared";

import { ProblemError } from "../http/problem-error.ts";
import type { ValkeyClient } from "./valkey.ts";

export const DATABASE = Symbol("DATABASE");

export type OptionalDatabase = Database | undefined;

export function createApiDatabase(
  url: string | undefined,
  max = 10,
  valkey?: ValkeyClient,
): OptionalDatabase {
  if (!url) return undefined;
  return createDatabase({
    url,
    max,
    applicationName: "clubadmin-api",
    // #8: a relationship change counts on the next request, on every instance.
    ...(valkey ? { onCommit: invalidateOnCommit(cacheVersions(valkey)) } : {}),
  });
}

/**
 * The authorization caches' version counters in Valkey, bumped right after a
 * commit (as the worker does when it handles the event: INCR is safe to
 * repeat). Open apps refresh what the person may do (P1.15 A2). Failures are
 * ignored: the worker bumps them again.
 */
export function cacheVersions(valkey: NonNullable<ValkeyClient>): CacheVersions {
  return {
    async bump(keys) {
      if (valkey.status !== "ready") return;
      const pipeline = valkey.multi();
      for (const key of keys) pipeline.incr(key).expire(key, AUTHZ_VERSION_TTL_SECONDS);
      await pipeline.exec();
      const prefix = relationshipVersionKey("");
      await Promise.all(
        keys
          .filter((k) => k.startsWith(prefix))
          .map((k) =>
            valkey
              .publish(
                realtimePersonChannel(k.slice(prefix.length)),
                JSON.stringify({ type: "authz.changed" }),
              )
              .catch(() => 0),
          ),
      );
    },
  };
}

/**
 * Services get a Database even when DATABASE_URL is not set (unit tests of the
 * HTTP layer); every call then fails as "unavailable".
 */
export function requireDatabase(db: OptionalDatabase): Database {
  if (db) return db;
  const unavailable = (): never => {
    throw new ProblemError("unavailable", { detail: "database not configured" });
  };
  return {
    withTenant: unavailable,
    withActor: unavailable,
    withSystem: unavailable,
    ping: unavailable,
    migrationStatus: unavailable,
    close: async () => {},
  };
}
