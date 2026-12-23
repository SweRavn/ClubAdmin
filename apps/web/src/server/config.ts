// SPDX-License-Identifier: AGPL-3.0-only
// Server-side configuration of the web app (BFF), validated once. Values come
// from the environment (in development: the repository's .env.local, loaded
// by next.config.ts).

import { envBoolean, parseConfig } from "@laganda/server-kit/config";
import { devAuthViolation, PRODUCT_NAME, PRODUCT_NAME_PATTERN, z } from "@laganda/shared";

/** The product's name in everything people see (ADR 0071). */
const productNameSchema = z.string().regex(PRODUCT_NAME_PATTERN).default(PRODUCT_NAME);

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("production"),
    DEPLOYMENT_MODE: z.enum(["self_hosted", "hosted"]).default("self_hosted"),
    PUBLIC_WEB_URL: z.url().default("https://laganda.localhost"),
    PRODUCT_NAME: productNameSchema,
    /** The API as the BFF reaches it (server to server). */
    API_INTERNAL_URL: z.url().default("http://127.0.0.1:4000"),
    VALKEY_URL: z.string().default("redis://127.0.0.1:6379"),
    /** AES-256-GCM key (base64, 32 bytes) for the tokens in session records. */
    SESSION_ENCRYPTION_KEY: z.string().optional(),
    AUTH_ISSUER: z.url().optional(),
    AUTH_WEB_CLIENT_ID: z.string().optional(),
    AUTH_WEB_CLIENT_SECRET: z.string().optional(),
    /** Zitadel project; requested as audience so the API accepts the access token. */
    AUTH_PROJECT_ID: z.string().optional(),
    /** A test server (ADR 0075): a banner on every page, and search engines stay out. */
    TEST_SERVER: envBoolean(false),
    DEV_AUTH: envBoolean(false),
    /** A load-test stack (P3.16): DEV_AUTH in production with URLs that are not public. */
    LOAD_TEST: envBoolean(false),
    DEV_AUTH_KEY: z.string().min(32).optional(),
    /** Where this installation's code is published (AGPL); vulnerabilities are reported there. */
    SOURCE_URL: z.url().default("https://github.com/SweRavn/ClubAdmin"),
    /** Shown where only the operators can help (a refused club creation, S.1). */
    OPERATOR_CONTACT_EMAIL: z.preprocess((v) => (v === "" ? undefined : v), z.email().optional()),
    /** Login attempts (/auth/*) per client IP and minute. */
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),
    /**
     * App links for invitation links (P3.2): the Android app's package and
     * its signing certificates' SHA-256 fingerprints (comma-separated), and
     * the iOS app ID ("TEAMID.bundle.id"). Unset: the files are not served.
     */
    MOBILE_ANDROID_PACKAGE: z.string().default("eu.laganda.app"),
    MOBILE_ANDROID_CERT_SHA256: z.string().optional(),
    MOBILE_IOS_APP_ID: z.string().optional(),
  })
  .superRefine((config, ctx) => {
    const devAuth = devAuthViolation(config);
    if (devAuth) ctx.addIssue({ code: "custom", path: ["DEV_AUTH"], message: devAuth });
    if (config.DEV_AUTH && !config.DEV_AUTH_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["DEV_AUTH_KEY"],
        message: "required when DEV_AUTH=true",
      });
    }
    if (config.NODE_ENV === "production" && !config.SESSION_ENCRYPTION_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["SESSION_ENCRYPTION_KEY"],
        message: "required in production",
      });
    }
  });

export type WebConfig = z.infer<typeof schema>;

export const parseWebConfig = (env: NodeJS.ProcessEnv): WebConfig => parseConfig(schema, env);

let cached: WebConfig | undefined;
export function webConfig(): WebConfig {
  cached ??= parseWebConfig(process.env);
  return cached;
}

/**
 * The product's name alone: messages are also loaded while the image is
 * built, where the rest of the configuration does not exist.
 */
export const webProductName = (env: NodeJS.ProcessEnv = process.env): string =>
  parseConfig(z.object({ PRODUCT_NAME: productNameSchema }), env).PRODUCT_NAME;

/** A test server (ADR 0075); read alone, as the product's name is. */
export const isTestServer = (env: NodeJS.ProcessEnv = process.env): boolean =>
  parseConfig(z.object({ TEST_SERVER: envBoolean(false) }), env).TEST_SERVER;

/** Real login is configured (Zitadel client registered by pnpm auth:configure). */
export const oidcConfigured = (config: WebConfig): boolean =>
  Boolean(config.AUTH_ISSUER && config.AUTH_WEB_CLIENT_ID && config.AUTH_WEB_CLIENT_SECRET);

/**
 * Origins of payment providers' hosted pages (P1.13, e.g.
 * https://checkout.stripe.com): forms may be redirected there (CSP
 * form-action) and actions may answer with a link there. Comma-separated.
 */
export function checkoutOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.BILLING_CHECKOUT_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .flatMap((o) => {
      try {
        const url = new URL(o);
        return url.protocol === "https:" ? [url.origin] : [];
      } catch {
        return [];
      }
    });
}
