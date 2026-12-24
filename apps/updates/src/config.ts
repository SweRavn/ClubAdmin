// SPDX-License-Identifier: AGPL-3.0-only
import { parseConfig } from "@laganda/server-kit";
import { type ObjectStorageConfig, objectStorageConfig } from "@laganda/server-kit/object-storage";
import { z } from "@laganda/shared";

/** Only what this server needs: compose.prod.yml gives it nothing else. */
const configSchema = z.object({
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  UPDATES_HOST: z.string().default("127.0.0.1"),
  UPDATES_PORT: z.coerce.number().int().min(0).max(65_535).default(4100),
  /** The role laganda_updates: reads the served updates and nothing else. */
  DATABASE_UPDATES_URL: z.string().min(1),
  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().min(1),
  S3_BUCKET_UPDATES: z.string().default("app-updates"),
  /** A key that may only read the bucket. */
  UPDATES_S3_ACCESS_KEY_ID: z.string().min(1),
  UPDATES_S3_SECRET_ACCESS_KEY: z.string().min(1),
});

export interface UpdatesConfig {
  logLevel: z.infer<typeof configSchema>["LOG_LEVEL"];
  host: string;
  port: number;
  databaseUrl: string;
  storage: ObjectStorageConfig;
}

export function loadUpdatesConfig(env: NodeJS.ProcessEnv = process.env): UpdatesConfig {
  const c = parseConfig(configSchema, env);
  return {
    logLevel: c.LOG_LEVEL,
    host: c.UPDATES_HOST,
    port: c.UPDATES_PORT,
    databaseUrl: c.DATABASE_UPDATES_URL,
    storage: objectStorageConfig({
      S3_ENDPOINT: c.S3_ENDPOINT,
      S3_REGION: c.S3_REGION,
      S3_BUCKET_FILES: c.S3_BUCKET_UPDATES,
      S3_ACCESS_KEY_ID: c.UPDATES_S3_ACCESS_KEY_ID,
      S3_SECRET_ACCESS_KEY: c.UPDATES_S3_SECRET_ACCESS_KEY,
    })!,
  };
}
