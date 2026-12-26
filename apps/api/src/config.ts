// SPDX-License-Identifier: AGPL-3.0-only
import {
  baseConfigShape,
  billingSellerIssues,
  envBoolean,
  envList,
  parseConfig,
} from "@laganda/server-kit";
import { mailConfigShape } from "@laganda/server-kit/mail";
import { notificationsConfigShape } from "@laganda/server-kit/notifications";
import {
  objectStorageConfigIssues,
  objectStorageConfigShape,
} from "@laganda/server-kit/object-storage";
import { paymentsConfigIssues, paymentsConfigShape } from "@laganda/server-kit/payments";
import {
  AppVersionSchema,
  CHALLENGE_MAX_BITS,
  devAuthViolation,
  ERASURE_GRACE_DAYS,
  isPrivateUrl,
  z,
} from "@laganda/shared";

/** The dummy values of .env.example: known to everybody, so never a secret or an ID in production. */
const PLACEHOLDER = /change-me|^0{6,}$|A{43}=/i;
const CONFIGURE_LOGIN =
  "run scripts/install.sh again (or pnpm auth:configure) to set it, see docs/operations/production.md";

export const apiConfigSchema = z
  .object({
    ...baseConfigShape,
    ...objectStorageConfigShape,
    ...notificationsConfigShape,
    // What the worker sends email with: the API only says which addresses get none.
    ...mailConfigShape,
    ...paymentsConfigShape,
    /**
     * The app's switch to the test server (S.4, ADR 0086): on in production
     * once there is a test server. Never on together with TEST_SERVER.
     */
    TEST_SERVER_SWITCH: envBoolean(false),
    API_HOST: z.string().default("0.0.0.0"),
    API_PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
    PUBLIC_WEB_URL: z.url().default("https://laganda.localhost"),
    /** The API's public URL (P2.1: the real-time WebSocket URL handed to clients). */
    PUBLIC_API_URL: z.url().default("https://api.laganda.localhost"),
    /** Real-time connections per person and API instance (P2.1). */
    REALTIME_MAX_CONNECTIONS_PER_PERSON: z.coerce.number().int().min(1).max(100).default(10),
    /**
     * Signs the answer links in calendar feeds (P1.11, at least 32
     * characters). Without it feeds are not offered; production refuses to
     * start with FEATURE_CALENDAR_FEEDS on and no key. Rotating it ends all
     * answer links (feeds carry new ones at their next fetch).
     */
    CALENDAR_TOKEN_KEY: z.string().min(32).optional(),
    /** Seconds a rendered feed is kept in Valkey (decision 9); 0 renders every fetch. */
    CALENDAR_FEED_CACHE_SECONDS: z.coerce.number().int().min(0).max(3600).default(60),
    /** Origins allowed to call the API from a browser (comma-separated). Defaults to PUBLIC_WEB_URL. */
    CORS_ORIGINS: envList(),
    /** Fastify trustProxy: which proxies may set X-Forwarded-For (Caddy). */
    TRUST_PROXY: z.string().default("loopback,uniquelocal"),
    DATABASE_URL: z.string().optional(),
    /** Connections per API instance (behind PgBouncer: its pool size divided by the instances). */
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    VALKEY_URL: z.string().optional(),
    /** Field encryption master keys, `id:base64key` comma-separated, current first (docs/security.md). */
    ENCRYPTION_MASTER_KEYS: z.string().optional(),
    /** Key for blind indexes (matching encrypted values), base64, 32 bytes. */
    BLIND_INDEX_KEY: z.string().optional(),
    /**
     * OIDC issuer (Zitadel). Without it only DEV_AUTH tokens are accepted.
     * Required in production, as are AUTH_AUDIENCE and ZITADEL_API_TOKEN
     * (not under LOAD_TEST, whose logins are DEV_AUTH's).
     */
    AUTH_ISSUER: z.url().optional(),
    /**
     * Required audience of access tokens: the Zitadel project ID (pnpm
     * auth:configure). Always needed with AUTH_ISSUER: without it, a token
     * issued to any other application of the same Zitadel would be accepted.
     */
    AUTH_AUDIENCE: z.string().optional(),
    /** Client ID of the mobile app in Zitadel (pnpm auth:configure): its sessions are listed in /me/sessions. */
    AUTH_MOBILE_CLIENT_ID: z.string().optional(),
    /** JWKS URL; defaults to the issuer's /oauth/v2/keys. */
    AUTH_JWKS_URL: z.url().optional(),
    /** Zitadel API base URL for session revocation; defaults to AUTH_ISSUER. */
    ZITADEL_API_URL: z.url().optional(),
    /**
     * Token of the laganda-api machine user (pnpm auth:configure): ends
     * Zitadel sessions, and deletes the Zitadel user of a deleted account
     * (without it, no such erasure finishes).
     */
    ZITADEL_API_TOKEN: z.string().optional(),
    /** Refuse new passwords from known data breaches (S.1, ADR 0005); off for air-gapped installations. */
    PASSWORD_BREACH_CHECK: z.enum(["on", "off"]).default("on"),
    /** Have I Been Pwned's range API (or a mirror of it). */
    PASSWORD_BREACH_RANGE_URL: z.url().default("https://api.pwnedpasswords.com"),
    /** Signs Zitadel's calls to /internal/zitadel/password-check (pnpm auth:configure). */
    ZITADEL_PASSWORD_CHECK_KEY: z.string().optional(),
    /** Signs Zitadel's calls to /internal/zitadel/login-events (pnpm auth:configure). */
    ZITADEL_LOGIN_EVENTS_KEY: z.string().optional(),
    /** The Riksbank's SWEA API for exchange rates (P3.5); the key is optional (higher limits). */
    RIKSBANK_API_URL: z.url().default("https://api.riksbank.se/swea/v1"),
    RIKSBANK_API_KEY: z.string().min(1).optional(),
    /** Development login (docs/seed-data.md); refused outside development. */
    DEV_AUTH: envBoolean(false),
    /**
     * A load-test stack (P3.16, load/README.md): DEV_AUTH with
     * NODE_ENV=production. Refused with a public PUBLIC_WEB_URL or
     * PUBLIC_API_URL and with DEPLOYMENT_MODE=hosted.
     */
    LOAD_TEST: envBoolean(false),
    /** HS256 key shared with the web app for DEV_AUTH tokens (at least 32 characters). */
    DEV_AUTH_KEY: z.string().min(32).optional(),
    BODY_LIMIT_BYTES: z.coerce.number().int().positive().default(1_048_576),
    REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
    /** Requests per client IP and window without a valid login (docs/security.md, "Rate limits"). */
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
    /** Prefix of the rate-limit counters in Valkey (deployments or test runs sharing one Valkey). */
    RATE_LIMIT_NAMESPACE: z
      .string()
      .regex(/^[a-z0-9-]+$/)
      .default("laganda"),
    /** Requests per account and window. */
    RATE_LIMIT_ACCOUNT_MAX: z.coerce.number().int().positive().default(600),
    /** Requests per client IP and window with a login: a backstop for shared addresses. */
    RATE_LIMIT_IP_BACKSTOP: z.coerce.number().int().positive().default(6000),
    /** Bulk reads (endpoints marked bulkRead) per club and window. */
    RATE_LIMIT_CLUB_BULK_MAX: z.coerce.number().int().positive().default(1200),
    /** Bulk reads per account and window. */
    RATE_LIMIT_ACCOUNT_BULK_MAX: z.coerce.number().int().positive().default(240),
    /** Club searches, join requests, invitation acceptances and club creations per account and hour. */
    RATE_LIMIT_JOINING_MAX: z.coerce.number().int().positive().default(120),
    /**
     * Proof-of-work challenges on suspicious sign-up and joining requests
     * (S.1 part B, docs/security.md, "Rate limits"). Off under LOAD_TEST.
     */
    ANTI_ABUSE_CHALLENGE: z.enum(["on", "off"]).default("on"),
    /** Zero bits per round: each step doubles the work (10: about a second on a phone). */
    ANTI_ABUSE_CHALLENGE_BITS: z.coerce.number().int().min(1).max(CHALLENGE_MAX_BITS).default(10),
    /** Challenged routes per account and hour, and per address and hour, before a request is suspicious. */
    ANTI_ABUSE_SOFT_ACCOUNT_MAX: z.coerce.number().int().min(0).default(10),
    ANTI_ABUSE_SOFT_IP_MAX: z.coerce.number().int().min(0).default(20),
    /** Suspicious requests let through per hour from clients that cannot solve (no JavaScript). */
    RATE_LIMIT_UNCHALLENGED_ACCOUNT_MAX: z.coerce.number().int().min(0).default(5),
    RATE_LIMIT_UNCHALLENGED_IP_MAX: z.coerce.number().int().min(0).default(10),
    /** Hosted service only: clubs created per login-email domain in 24 hours. */
    CLUB_CREATIONS_PER_DOMAIN_DAY: z.coerce.number().int().positive().default(3),
    /** The same for the public mail providers below, which many clubs share. */
    CLUB_CREATIONS_PER_PUBLIC_DOMAIN_DAY: z.coerce.number().int().positive().default(200),
    /** Public mail providers, comma-separated; empty: the built-in list (anti-abuse module). */
    PUBLIC_EMAIL_DOMAINS: envList(),
    /** History panels and the audit log per account and minute (P1.9, ADR 0042). */
    RATE_LIMIT_HISTORY_MAX: z.coerce.number().int().positive().default(30),
    /** Member register exports (P1.2) per person and club, and per club, in 24 hours. */
    MEMBER_EXPORTS_PER_PERSON_DAY: z.coerce.number().int().positive().default(10),
    MEMBER_EXPORTS_PER_CLUB_DAY: z.coerce.number().int().positive().default(30),
    /**
     * The file archive's storage per club in MB (P2.2, ADR 0049 decision 6)
     * unless the club's plan sets `storage_gb` (billing on).
     */
    DOCUMENTS_CLUB_LIMIT_MB: z.coerce.number().int().positive().default(100),
    /**
     * Announcement emails per club in 24 hours (P2.3, ADR 0053); 0 or unset:
     * no limit. Over it the email channel is refused before sending.
     */
    ANNOUNCEMENT_EMAILS_PER_CLUB_DAY: z.coerce.number().int().min(0).default(0),
    /** Member imports (P1.3b) started per club in 24 hours. */
    MEMBER_IMPORTS_PER_CLUB_DAY: z.coerce.number().int().positive().default(20),
    /** Invitations imports send per club in 24 hours (the rest are left out and counted). */
    MEMBER_IMPORT_INVITATIONS_PER_CLUB_DAY: z.coerce.number().int().positive().default(2000),
    /**
     * The retention role's connection (laganda_retention): the erasure job
     * (P1.8b) runs privacy.erase_person with it. Without it, erasures wait
     * with error_code erasure_unavailable.
     */
    DATABASE_RETENTION_URL: z.string().optional(),
    /**
     * History and audit reads (P1.9, ADR 0042): their own small pool, so a
     * burst of history reads never takes connections from the main pool.
     * May point at a streaming replica (same roles and functions); default
     * DATABASE_URL.
     */
    HISTORY_DATABASE_URL: z.string().optional(),
    HISTORY_POOL_MAX: z.coerce.number().int().min(1).max(20).default(2),
    /** Statement timeout of history reads; a timeout is the problem history_timeout. */
    HISTORY_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(100).max(60_000).default(3000),
    /** Days between an account deletion or ward erasure request and the erasure (P1.8b). */
    ERASURE_GRACE_DAYS: z.coerce
      .number()
      .int()
      .min(ERASURE_GRACE_DAYS.min)
      .max(ERASURE_GRACE_DAYS.max)
      .default(ERASURE_GRACE_DAYS.default),
    /** Run the API jobs in this process (ADR 0033): member imports, expiring event offers (P1.6). */
    MEMBER_IMPORT_JOBS: envBoolean(true),
    /** Import jobs at a time in this process. */
    MEMBER_IMPORT_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(1),
    /** Batches of one import written at the same time (database connections it uses). */
    MEMBER_IMPORT_BATCH_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(4),
    /** First logins (account creation) per client IP and minute. */
    RATE_LIMIT_PROVISIONING_MAX: z.coerce.number().int().positive().default(10),
    /** App versions below this must update (GET /meta/client, ADR 0029); per platform with _IOS / _ANDROID. */
    MOBILE_MIN_VERSION: AppVersionSchema.default("0.0.0"),
    MOBILE_MIN_VERSION_IOS: AppVersionSchema.optional(),
    MOBILE_MIN_VERSION_ANDROID: AppVersionSchema.optional(),
    /** App versions below this are asked to update. */
    MOBILE_RECOMMENDED_VERSION: AppVersionSchema.default("0.0.0"),
    MOBILE_RECOMMENDED_VERSION_IOS: AppVersionSchema.optional(),
    MOBILE_RECOMMENDED_VERSION_ANDROID: AppVersionSchema.optional(),
    /** Store pages of the published apps. */
    MOBILE_STORE_URL_IOS: z.url().optional(),
    MOBILE_STORE_URL_ANDROID: z.url().optional(),
    /** Feature flags for the apps: "name,other=false" (a bare name is on). */
    FEATURE_FLAGS: z.string().default(""),
    /** Backups are configured (infra/backup); otherwise GET /ops/backup-status warns. */
    BACKUP_ENABLED: envBoolean(false),
    /** Backup status warnings: database backup older than this many hours. */
    BACKUP_WARN_AFTER_HOURS: z.coerce.number().int().positive().default(24),
    /** File replication older than this many hours. */
    FILES_BACKUP_WARN_AFTER_HOURS: z.coerce.number().int().positive().default(3),
    /** No passed restore verification for this many days. */
    RESTORE_VERIFICATION_WARN_AFTER_DAYS: z.coerce.number().int().positive().default(8),
    /**
     * The bundled plugins this installation installs (P2.7, ADR 0051),
     * comma-separated ids; empty: all of them. A plugin that is listed but
     * unknown or incompatible stops the start.
     */
    PLUGINS: envList(),
    /**
     * Watched feeds (P3.19): hosts the fetcher may reach even though they
     * resolve to a private address, comma-separated (a local fixture feed in
     * development and tests; never set in production).
     */
    WATCH_FETCH_PRIVATE_HOSTS: envList(),
    /** Serve /api/v1/openapi.json. Defaults to on in development only. */
    OPENAPI_ENABLED: envBoolean(false).optional(),
  })
  .superRefine((config, ctx) => {
    const devAuth = devAuthViolation(config);
    if (devAuth) ctx.addIssue({ code: "custom", path: ["DEV_AUTH"], message: devAuth });
    for (const issue of [...billingSellerIssues(config), ...paymentsConfigIssues(config)]) {
      ctx.addIssue({ code: "custom", path: [issue.variable], message: issue.message });
    }
    for (const issue of objectStorageConfigIssues(config)) {
      ctx.addIssue({ code: "custom", path: [issue.variable], message: issue.message });
    }
    if (config.PUSH_PROVIDER && !config.NOTIFICATION_TOKEN_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["NOTIFICATION_TOKEN_KEY"],
        message: "required with PUSH_PROVIDER",
      });
    }
    if (
      config.NODE_ENV === "production" &&
      config.FEATURE_CALENDAR_FEEDS !== false &&
      !config.CALENDAR_TOKEN_KEY
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["CALENDAR_TOKEN_KEY"],
        message: "required while FEATURE_CALENDAR_FEEDS is on",
      });
    }
    if (config.DEV_AUTH && !config.DEV_AUTH_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["DEV_AUTH_KEY"],
        message: "required when DEV_AUTH=true",
      });
    }
    if (config.AUTH_ISSUER && !config.AUTH_AUDIENCE) {
      ctx.addIssue({
        code: "custom",
        path: ["AUTH_AUDIENCE"],
        message: `required with AUTH_ISSUER (the Zitadel project's ID): ${CONFIGURE_LOGIN}`,
      });
    }
    if (config.NODE_ENV === "production") {
      if (!config.LOAD_TEST) {
        for (const key of ["AUTH_ISSUER", "AUTH_AUDIENCE", "ZITADEL_API_TOKEN"] as const) {
          if (!config[key] && !(key === "AUTH_AUDIENCE" && config.AUTH_ISSUER)) {
            ctx.addIssue({
              code: "custom",
              path: [key],
              message: `required in production: ${CONFIGURE_LOGIN}`,
            });
          }
        }
        if (
          config.AUTH_ISSUER &&
          isPrivateUrl(config.AUTH_ISSUER) &&
          !isPrivateUrl(config.PUBLIC_WEB_URL)
        ) {
          ctx.addIssue({
            code: "custom",
            path: ["AUTH_ISSUER"],
            message:
              "is not a public address, but PUBLIC_WEB_URL is: set it to https://AUTH_DOMAIN",
          });
        }
      }
      for (const [key, value] of Object.entries(config)) {
        if (typeof value === "string" && PLACEHOLDER.test(value)) {
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: "still has its dummy value from .env.example: set a real one",
          });
        }
      }
      for (const key of [
        "DATABASE_URL",
        "VALKEY_URL",
        "ENCRYPTION_MASTER_KEYS",
        "BLIND_INDEX_KEY",
      ] as const) {
        if (!config[key])
          ctx.addIssue({ code: "custom", path: [key], message: "required in production" });
      }
    }
  })
  .transform((config) => ({
    ...config,
    CORS_ORIGINS:
      config.CORS_ORIGINS.length > 0
        ? config.CORS_ORIGINS
        : [new URL(config.PUBLIC_WEB_URL).origin],
    OPENAPI_ENABLED: config.OPENAPI_ENABLED ?? config.NODE_ENV === "development",
  }));

export type ApiConfig = z.infer<typeof apiConfigSchema>;

export const loadApiConfig = (env: NodeJS.ProcessEnv = process.env): ApiConfig =>
  parseConfig(apiConfigSchema, env);

/** Dependency-injection token for the configuration. */
export const API_CONFIG = Symbol("API_CONFIG");

/** CLUB_CREATION, or its default: open on the hosted service, operators only when self-hosted (ADR 0018). */
export const clubCreationMode = (
  config: Pick<ApiConfig, "CLUB_CREATION" | "DEPLOYMENT_MODE">,
): "open" | "approval" | "operators_only" =>
  config.CLUB_CREATION ?? (config.DEPLOYMENT_MODE === "hosted" ? "open" : "operators_only");
