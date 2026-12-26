#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Entry point for the pnpm dev:* scripts. Usage: node packages/devtools/src/cli.ts <command>

import { X509Certificate } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

import {
  addTestUser,
  bootstrap,
  endTestUser,
  listTestUsers,
  migrate,
  passwordsFromEnv,
  withAdminConnection,
} from "@laganda/db/admin";

import { exportCaddyRootCert } from "./caddy.ts";
import {
  compose,
  DEV_SERVICES,
  ensureBackupImage,
  notRunning,
  PROJECT_NAME,
  serviceStates,
} from "./compose.ts";
import { doctor } from "./doctor.ts";
import { ensureEnvLocal, loadEnv, outdatedEnvReason, requireEnv, setEnvValues } from "./env.ts";
import { setupGarage } from "./garage.ts";
import { fetchWithCa, isCertificateError, servedChain } from "./https.ts";
import {
  idpPersonas,
  idpSyncRefusal,
  parseTestLogins,
  syncPersonas,
  syncTestLogins,
} from "./idp-sync.ts";
import { ensureOperatorLogin, grantOperator } from "./operator.ts";
import { caddyRootCertFile } from "./paths.ts";
import { run } from "./process.ts";
import { smoke } from "./smoke.ts";
import { trustCa, trustCaOnDevice } from "./trust-ca.ts";
import { configureZitadel } from "./zitadel.ts";
import { readZitadelAdminPat } from "./zitadel-pat.ts";

const USAGE = `Usage: pnpm dev[:command]

  dev            start services, then all apps in watch mode
  services       start services only (--full also starts ClamAV; --backup enables
                 WAL archiving and the backup sidecar, kept in .env.local)
  down           stop services (data is kept)
  logs [service] follow service logs
  clean          stop services and delete all their data (--yes to skip the question)
  doctor         check this machine and the running services
  trust-ca       trust Caddy's local CA in the OS (--print to only show the commands);
                 --ios: booted iOS simulators, --android: the running Android emulator
  smoke          check that every service works end to end
  auth-configure apply infra/zitadel/ to Zitadel (also run by services); --print only prints the results
  idp-sync       create the demo personas as Zitadel users (password demo-password-123; development
                 and demo installations only)

Installations (scripts/install.sh runs these in the tools image, with ZITADEL_URL and ZITADEL_PAT):
  garage-setup   Garage's layout, the application's access key and the files bucket (GARAGE_ADMIN_URL)
  test-logins    the testers' own logins on a test server (TEST_SERVER=true, TEST_LOGINS=persona=email,…);
                 prints a one-time password for each login it creates
  operator       the first operator: a Zitadel user for OPERATOR_EMAIL (prints a one-time password
                 when it creates one), and the operator role once that person has logged in
  test-users     who may switch the app to the test server (ADR 0086), as /ops/test-users:
                 test-users list
                 test-users add <login address> <short name> <why>
                 test-users end <id from the list>`;

/** Caddy's CA from the running container, or the copy exported earlier. */
function localCa(): string {
  try {
    return exportCaddyRootCert();
  } catch (error) {
    if (existsSync(caddyRootCertFile)) return readFileSync(caddyRootCertFile, "utf8");
    throw error;
  }
}

/**
 * Applies the Zitadel configuration as code (idempotent). In development the
 * token comes from the bootstrap volume and the results go to .env.local;
 * operators pass ZITADEL_URL and ZITADEL_PAT and use --print.
 */
async function authConfigure(print: boolean): Promise<boolean> {
  const env = loadEnv();
  for (const [key, value] of Object.entries(process.env)) if (value) env.set(key, value);
  const baseUrl = env.get("ZITADEL_URL") ?? requireEnv(env, "AUTH_ISSUER");
  const token = env.get("ZITADEL_PAT") ?? readZitadelAdminPat();
  // Development: Caddy's local CA on 127.0.0.1. Installations pass ZITADEL_URL
  // and reach Zitadel by name (NODE_EXTRA_CA_CERTS for a local CA).
  const local = !env.get("ZITADEL_URL") && new URL(baseUrl).hostname.endsWith(".localhost");
  const { changes, outputs } = await configureZitadel({
    baseUrl,
    token,
    variables: env,
    userSignup: env.get("USER_SIGNUP") === "invite_only" ? "invite_only" : "open",
    passwordBreachCheck: env.get("PASSWORD_BREACH_CHECK") === "off" ? "off" : "on",
    existing: {
      webClientId: env.get("AUTH_WEB_CLIENT_ID"),
      webClientSecret: env.get("AUTH_WEB_CLIENT_SECRET"),
      apiToken: env.get("ZITADEL_API_TOKEN"),
      loginToken: env.get("ZITADEL_LOGIN_TOKEN"),
    },
    log: (message) => console.log(`Zitadel: ${message}`),
    // Development: Caddy's local CA, connecting to 127.0.0.1 for *.localhost.
    ...(local ? { fetch: fetchWithCa(localCa()) } : {}),
  });
  if (print) {
    for (const [key, value] of Object.entries(outputs)) console.log(`${key}=${value}`);
    return true;
  }
  const written = setEnvValues({ AUTH_AUDIENCE: outputs.AUTH_PROJECT_ID, ...outputs });
  console.log(
    changes.length === 0 && written.length === 0
      ? "Zitadel: up to date"
      : `Zitadel: configured${written.length > 0 ? ` (.env.local: ${written.join(", ")})` : ""}`,
  );
  return true;
}

/** The demo personas as users of the local Zitadel (P1.6b, docs/seed-data.md). */
async function idpSync(): Promise<boolean> {
  const env = loadEnv();
  for (const [key, value] of Object.entries(process.env)) if (value) env.set(key, value);
  const refusal = idpSyncRefusal(env);
  if (refusal) {
    console.error(`idp-sync is for development only: ${refusal}.`);
    return false;
  }
  const installation = env.get("ZITADEL_URL");
  const baseUrl = installation ?? requireEnv(env, "AUTH_ISSUER");
  const result = await withAdminConnection(requireEnv(env, "DATABASE_ADMIN_URL"), (query) =>
    syncPersonas({
      baseUrl,
      token: env.get("ZITADEL_PAT") ?? readZitadelAdminPat(),
      personas: idpPersonas(),
      query,
      ...(installation ? {} : { fetch: fetchWithCa(localCa()) }),
    }),
  );
  console.log(
    `Zitadel: ${result.created} personas created, ${result.updated} updated, ${result.linked} accounts linked (password demo-password-123)`,
  );
  return true;
}

/** A test server's logins (install.sh --test-server, ADR 0075). */
async function testLogins(): Promise<boolean> {
  const env = installationEnv();
  if (env.get("TEST_SERVER") !== "true") {
    console.error("test-logins is for test servers only (scripts/install.sh --test-server).");
    return false;
  }
  const personas = idpPersonas();
  const logins = parseTestLogins(requireEnv(env, "TEST_LOGINS"), personas);
  const operator = env.get("OPERATOR_EMAIL")?.toLowerCase();
  if (logins.some(({ email }) => email.toLowerCase() === operator)) {
    console.error("The operator's address is a login of its own: give the persona another one.");
    return false;
  }
  const results = await withAdminConnection(requireEnv(env, "DATABASE_ADMIN_URL"), (query) =>
    syncTestLogins({
      baseUrl: requireEnv(env, "ZITADEL_URL"),
      token: requireEnv(env, "ZITADEL_PAT"),
      logins,
      personas,
      query,
    }),
  );
  for (const { key, email, initialPassword } of results) {
    const password = initialPassword ? `one-time password ${initialPassword}` : "unchanged";
    console.log(`  ${key.padEnd(10)} ${email}   ${password}`);
  }
  return true;
}

/** Settings from .env, .env.local and the process environment (which wins). */
function installationEnv(): Map<string, string> {
  const env = loadEnv();
  for (const [key, value] of Object.entries(process.env)) if (value) env.set(key, value);
  return env;
}

/** Garage for an installation (scripts/install.sh): layout, the application's key, the files bucket. */
async function garageSetup(): Promise<boolean> {
  const env = installationEnv();
  // The update server's key (install.sh --updates, P3.17): it can only read.
  const updatesKey = env.get("UPDATES_S3_ACCESS_KEY_ID");
  const updatesBucket = env.get("S3_BUCKET_UPDATES") ?? "app-updates";
  const changes = await setupGarage({
    adminUrl: env.get("GARAGE_ADMIN_URL") ?? "http://garage:3903",
    adminToken: requireEnv(env, "GARAGE_ADMIN_TOKEN"),
    accessKeyId: requireEnv(env, "S3_ACCESS_KEY_ID"),
    secretAccessKey: requireEnv(env, "S3_SECRET_ACCESS_KEY"),
    buckets: [requireEnv(env, "S3_BUCKET_FILES"), ...(updatesKey ? [updatesBucket] : [])],
    keys: updatesKey
      ? [
          {
            accessKeyId: updatesKey,
            secretAccessKey: requireEnv(env, "UPDATES_S3_SECRET_ACCESS_KEY"),
            name: "laganda-updates",
            grants: [{ bucket: updatesBucket, write: false }],
          },
        ]
      : [],
  });
  console.log(
    changes.length === 0 ? "Garage: up to date" : changes.map((c) => `Garage: ${c}`).join("\n"),
  );
  return true;
}

/**
 * The first operator (scripts/install.sh): the Zitadel user, then the role
 * once the person has logged in. Prints OPERATOR_PASSWORD=… only when the
 * user was created now (install.sh shows it once).
 */
async function operator(): Promise<boolean> {
  const env = installationEnv();
  const email = requireEnv(env, "OPERATOR_EMAIL");
  const login = await ensureOperatorLogin({
    baseUrl: env.get("ZITADEL_URL") ?? requireEnv(env, "AUTH_ISSUER"),
    token: env.get("ZITADEL_PAT") ?? readZitadelAdminPat(),
    email,
  });
  if (login.initialPassword) console.log(`OPERATOR_PASSWORD=${login.initialPassword}`);
  const result = await withAdminConnection(requireEnv(env, "DATABASE_ADMIN_URL"), (query) =>
    grantOperator(query, login.userId),
  );
  console.log(`OPERATOR_ROLE=${result}`);
  return true;
}

/** Who may switch the app to the test server (S.4): beside /ops/test-users. */
async function testUsers([action, ...args]: string[]): Promise<boolean> {
  const adminUrl = requireEnv(installationEnv(), "DATABASE_ADMIN_URL");
  const [first, label, reason] = args;
  if (action === "list" && args.length === 0) {
    const users = await withAdminConnection(adminUrl, listTestUsers);
    for (const u of users) console.log(`${u.id}  ${u.since}  ${u.label}`);
    if (users.length === 0) console.log("Nobody.");
    return true;
  }
  if (action === "add" && first && label && reason && args.length === 3) {
    const result = await withAdminConnection(adminUrl, (query) =>
      addTestUser(query, { email: first, label, reason }),
    );
    console.log(`TEST_USER=${result}`);
    return result === "added" || result === "already";
  }
  if (action === "end" && first && args.length === 1) {
    const ended = await withAdminConnection(adminUrl, (query) => endTestUser(query, first));
    console.log(ended ? "TEST_USER=ended" : "TEST_USER=not_found");
    return ended;
  }
  console.error(`test-users list | add <address> <short name> <why> | end <id>`);
  return false;
}

/**
 * authConfigure for `pnpm dev:services`. If Caddy serves a certificate its own
 * local CA does not verify (for example a stale chain after Caddy renewed its
 * intermediate certificate), Caddy is recreated once; if that does not help,
 * the error says what was served and how to start over.
 */
async function authConfigureLocal(): Promise<boolean> {
  try {
    return await authConfigure(false);
  } catch (error) {
    if (!isCertificateError(error)) throw error;
    console.log(`Zitadel: Caddy's certificate does not verify (${error.code}); recreating Caddy…`);
  }
  if ((await compose(["up", "--detach", "--wait", "--force-recreate", "caddy"])) !== 0) {
    console.error("\nCaddy did not start again. Run `pnpm dev:logs caddy`.");
    return false;
  }
  try {
    return await authConfigure(false);
  } catch (error) {
    if (!isCertificateError(error)) throw error;
    const issuer = requireEnv(loadEnv(), "AUTH_ISSUER");
    const ca = new X509Certificate(localCa());
    const served = await servedChain(issuer).catch((cause: unknown) => [String(cause)]);
    console.error(`
The HTTPS certificate for ${issuer} cannot be verified with Caddy's local CA (${error.code}).
  Caddy's CA:  ${ca.subject.replace(/^CN=/, "")} (SHA-256 ${ca.fingerprint256.slice(0, 23)}…)
  Served by 127.0.0.1:${new URL(issuer).port || "443"}:
${served.map((line) => `    ${line}`).join("\n")}
If the issuer above is not Caddy Local Authority, another program answers on that port.
Otherwise start Caddy over with a new CA:
  pnpm dev:down && docker volume rm ${PROJECT_NAME}_caddy-data && pnpm dev:services && pnpm dev:trust-ca`);
    return false;
  }
}

const TRANSIENT = new Set(["ECONNRESET", "ECONNREFUSED", "EPIPE", "ETIMEDOUT"]);

/** The error's code, also when it is the cause of a fetch failure. */
function errorCode(error: unknown): string | undefined {
  const own = (error as { code?: unknown } | null)?.code;
  if (typeof own === "string") return own;
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
  return typeof cause === "string" ? cause : undefined;
}

/**
 * Retries a step whose connection is reset or refused: right after the
 * containers report healthy (above all after a WSL restart), Docker Desktop's
 * port proxy can still drop the first connections.
 */
async function retryTransient<T>(label: string, step: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await step();
    } catch (error) {
      const code = errorCode(error);
      if (attempt >= 6 || !code || !TRANSIENT.has(code)) throw error;
      console.log(`${label}: ${code}, trying again (${attempt}/5)…`);
      await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
    }
  }
}

async function startServices(full: boolean, enableBackup = false): Promise<boolean> {
  try {
    return await startServicesOnce(full, enableBackup);
  } catch (error) {
    const code = errorCode(error);
    if (!code || !TRANSIENT.has(code)) throw error;
    console.error(`
The services are up, but connections to them from here keep failing (${code}).
Docker Desktop's port forwarding is probably stale (often after \`wsl --shutdown\`).
Start the containers over (data is kept):
  pnpm dev:down && pnpm dev:services
If that does not help, restart Docker Desktop, then run \`pnpm dev:services\` again.`);
    return false;
  }
}

async function startServicesOnce(full: boolean, enableBackup: boolean): Promise<boolean> {
  const outdated = outdatedEnvReason(loadEnv());
  if (outdated) {
    console.error(outdated);
    return false;
  }
  const added = ensureEnvLocal();
  if (added.length > 0) console.log(`.env.local: generated ${added.length} setting(s).`);
  if (enableBackup && setEnvValues({ BACKUP_ENABLED: "true" }).length > 0) {
    console.log(".env.local: BACKUP_ENABLED=true (set it to false to stop backups)");
  }
  const backup = loadEnv().get("BACKUP_ENABLED") === "true";

  if (!(await ensureBackupImage())) {
    console.error("\nThe PostgreSQL image (infra/backup) did not build.");
    return false;
  }
  console.log("Starting services (first start downloads images and can take a few minutes)…");
  const up = (args: string[]) =>
    compose(["up", "--detach", "--wait", "--wait-timeout", "300", "--remove-orphans", ...args], {
      full,
    });
  // The login UI v2 starts once auth:configure has written its token (below).
  const services = [
    ...DEV_SERVICES.filter((s) => s !== "zitadel-login"),
    ...(full ? ["clamav"] : []),
  ];
  if ((await up(services)) !== 0) {
    // Docker Desktop on WSL loses bind-mount sources when it restarts; such
    // containers only start again once recreated.
    const stopped = notRunning(serviceStates(), services);
    if (stopped.length > 0) {
      console.log(`\nRecreating containers that did not start: ${stopped.join(", ")}…`);
    }
    if (stopped.length === 0 || (await up(["--force-recreate", ...stopped])) !== 0) {
      console.error(
        "\nServices did not become healthy. Run `pnpm dev:doctor` and `pnpm dev:logs`.",
      );
      return false;
    }
  }

  // Caddy reads its Caddyfile only when it starts, and `up` keeps a running
  // container whose file changed (a bind mount): load the current one.
  if (
    (await compose([
      "exec",
      "-T",
      "caddy",
      "caddy",
      "reload",
      "--config",
      "/etc/caddy/Caddyfile",
      "--adapter",
      "caddyfile",
    ])) !== 0
  ) {
    console.error(
      "\nCaddy did not load infra/docker/caddy/Caddyfile.dev. Run `pnpm dev:logs caddy`.",
    );
    return false;
  }

  const env = loadEnv();
  // The application's key gets the files bucket; the backup key (separate
  // credentials) reads it and writes the backup and replica buckets.
  const changes = await retryTransient("Garage", () =>
    setupGarage({
      adminUrl: `http://127.0.0.1:${env.get("GARAGE_ADMIN_PORT") ?? "3903"}`,
      adminToken: requireEnv(env, "GARAGE_ADMIN_TOKEN"),
      accessKeyId: requireEnv(env, "S3_ACCESS_KEY_ID"),
      secretAccessKey: requireEnv(env, "S3_SECRET_ACCESS_KEY"),
      buckets: [requireEnv(env, "S3_BUCKET_FILES")],
      keys: [
        {
          accessKeyId: requireEnv(env, "BACKUP_S3_ACCESS_KEY_ID"),
          secretAccessKey: requireEnv(env, "BACKUP_S3_SECRET_ACCESS_KEY"),
          name: "laganda-dev-backup",
          grants: [
            { bucket: requireEnv(env, "S3_BUCKET_FILES"), write: false },
            { bucket: requireEnv(env, "BACKUP_S3_BUCKET"), write: true },
            { bucket: requireEnv(env, "FILES_REPLICA_S3_BUCKET"), write: true },
          ],
        },
        {
          accessKeyId: requireEnv(env, "AUDIT_STREAM_S3_ACCESS_KEY_ID"),
          secretAccessKey: requireEnv(env, "AUDIT_STREAM_S3_SECRET_ACCESS_KEY"),
          name: "laganda-dev-audit-stream",
          grants: [{ bucket: requireEnv(env, "AUDIT_STREAM_S3_BUCKET"), write: true }],
        },
      ],
    }),
  );
  for (const change of changes) console.log(`Garage: ${change}`);

  // Database roles, grants and migrations (idempotent).
  await retryTransient("Database", () =>
    bootstrap({
      adminUrl: requireEnv(env, "DATABASE_ADMIN_URL"),
      passwords: passwordsFromEnv(Object.fromEntries(env)),
    }),
  );
  const migrated = await retryTransient("Database", () =>
    migrate({ ownerUrl: requireEnv(env, "DATABASE_OWNER_URL") }),
  );
  console.log(
    migrated.applied.length > 0
      ? `Database: applied ${migrated.applied.join(", ")}`
      : `Database: up to date (${migrated.alreadyApplied} migrations)`,
  );

  if (!(await authConfigureLocal())) return false;
  // The login UI v2 with the token auth:configure wrote to .env.local
  // (recreated only when it changed).
  if (
    (await compose(["up", "--detach", "--wait", "--wait-timeout", "180", "zitadel-login"])) !== 0
  ) {
    console.error("The login UI v2 did not start. Run `pnpm dev:logs zitadel-login`.");
    return false;
  }

  // The backup sidecar needs the buckets and the migrated ops schema.
  if (backup) {
    if ((await compose(["up", "--detach", "--wait", "backup"], { backup })) !== 0) {
      console.error("\nThe backup sidecar did not start. Run `pnpm dev:logs backup`.");
      return false;
    }
    console.log("Backups: on (pnpm dev:logs backup; restores: infra/backup/runbooks)");
  }

  const port = env.get("CADDY_HTTPS_PORT") ?? "443";
  const suffix = port === "443" ? "" : `:${port}`;
  console.log(`
Services are up:
  Web app      https://${env.get("APP_DOMAIN")}${suffix}
  Login        https://${env.get("AUTH_DOMAIN")}${suffix}   (admin: ${env.get("ZITADEL_ADMIN_EMAIL")}, password in .env.local)
  Email inbox  http://127.0.0.1:${env.get("MAILPIT_UI_PORT")}
  PostgreSQL   127.0.0.1:${env.get("POSTGRES_PORT")}   Valkey 127.0.0.1:${env.get("VALKEY_PORT")}   S3 ${env.get("S3_ENDPOINT")}
First time? Run \`pnpm dev:trust-ca\` once so browsers trust the HTTPS certificates.
`);
  return true;
}

async function confirm(question: string): Promise<boolean> {
  const { createInterface } = await import("node:readline/promises");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${question} [y/N] `);
  rl.close();
  return /^y(es)?$/i.test(answer.trim());
}

async function main(argv: string[]): Promise<number> {
  const [command = "dev", ...rest] = argv;
  const flag = (name: string) => rest.includes(name);

  switch (command) {
    case "dev":
      if (!(await startServices(flag("--full"), flag("--backup")))) return 1;
      // First start: load the demo scenario into the empty database (docs/seed-data.md).
      if ((await run("pnpm", ["db:seed", "--if-empty"], process.env)) !== 0) return 1;
      // Settings Node.js reads only at process start (Caddy's CA for https://auth.laganda.localhost).
      return run("pnpm", ["exec", "turbo", "run", "dev"], {
        ...process.env,
        NODE_EXTRA_CA_CERTS: loadEnv().get("NODE_EXTRA_CA_CERTS") ?? "",
        NEXT_TELEMETRY_DISABLED: "1",
      });
    case "services":
      return (await startServices(flag("--full"), flag("--backup"))) ? 0 : 1;
    case "down":
      return compose(["--profile", "full", "--profile", "backup", "down"]);
    case "logs":
      return compose(["--profile", "backup", "logs", "--follow", "--tail", "200", ...rest]);
    case "clean":
      if (
        !flag("--yes") &&
        !(await confirm("Delete all local Laganda service data (databases, files, emails)?"))
      ) {
        return 1;
      }
      return compose([
        "--profile",
        "full",
        "--profile",
        "backup",
        "down",
        "--volumes",
        "--remove-orphans",
      ]);
    case "doctor":
      return (await doctor()) ? 0 : 1;
    case "trust-ca":
      if (flag("--ios") || flag("--android")) {
        return (await trustCaOnDevice(flag("--ios") ? "ios" : "android", flag("--print"))) ? 0 : 1;
      }
      return (await trustCa(flag("--print"))) ? 0 : 1;
    case "smoke":
      return (await smoke()) ? 0 : 1;
    case "auth-configure":
      return (await authConfigure(flag("--print"))) ? 0 : 1;
    case "idp-sync":
      return (await idpSync()) ? 0 : 1;
    case "test-logins":
      return (await testLogins()) ? 0 : 1;
    case "garage-setup":
      return (await garageSetup()) ? 0 : 1;
    case "operator":
      return (await operator()) ? 0 : 1;
    case "test-users":
      return (await testUsers(rest)) ? 0 : 1;
    case "help":
    case "--help":
      console.log(USAGE);
      return 0;
    default:
      console.error(`Unknown command "${command}".\n\n${USAGE}`);
      return 1;
  }
}

process.exitCode = await main(process.argv.slice(2));
