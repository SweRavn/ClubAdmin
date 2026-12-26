// SPDX-License-Identifier: AGPL-3.0-only
// `pnpm auth:configure`: applies the desired Zitadel configuration in
// infra/zitadel/ (project, OIDC apps, login and password policies, branding,
// languages and login texts) through the Zitadel API, idempotently. Uses the
// personal access token of the `laganda-config` machine user (IAM_OWNER),
// created by Zitadel's first-instance setup (infra/docker/compose.yml).

import { createHmac } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { PRODUCT_NAME } from "@laganda/shared/product-name";

import { repoRoot } from "./paths.ts";

export const zitadelConfigDir = join(repoRoot, "infra", "zitadel");

type Json = Record<string, unknown>;

export interface DesiredApp {
  type: "oidc" | "api";
  appType?: string;
  authMethodType: string;
  redirectUris?: string[];
  postLogoutRedirectUris?: string[];
}

interface MachineUser {
  userName: string;
  name: string;
  instanceRoles: string[];
}

export interface DesiredConfig {
  project: { name: string };
  apps: Record<string, DesiredApp>;
  serviceUser: MachineUser;
  /** The login UI v2's own user (IAM_LOGIN_CLIENT only); its token goes to the login container. */
  loginUser: MachineUser;
  loginPolicy: Json;
  passwordComplexity: Json;
  lockout: Json;
  /** Token lifetimes: access and ID tokens at most 10 minutes (docs/architecture.md). */
  oidcSettings: Json;
  domainPolicy: Json;
  branding: Json;
  languages: { default: string; allowed: string[] };
  /** Which hosted login UI the apps use (v1 is built into Zitadel; v2 is the separate login app). */
  loginVersion: "v1" | "v2";
  /**
   * The breached-password check (ADR 0005): the Actions v2 target (our API,
   * through Caddy's internal port) and the requests that set a password.
   */
  passwordCheck: { name: string; endpoint: string; timeout: string; methods: string[] };
  /** Failed logins, lockouts and removed second factors: our API counts them for the alerts. */
  loginEvents: { name: string; endpoint: string; timeout: string; events: string[] };
}

/** Values written to .env.local (development) or printed for operators. */
export interface ConfigureOutputs {
  AUTH_PROJECT_ID: string;
  AUTH_WEB_CLIENT_ID: string;
  AUTH_WEB_CLIENT_SECRET?: string;
  AUTH_MOBILE_CLIENT_ID: string;
  ZITADEL_API_TOKEN?: string;
  /** The login UI v2 container's token (ZITADEL_SERVICE_USER_TOKEN). */
  ZITADEL_LOGIN_TOKEN?: string;
  /** Signs Zitadel's calls to the API's breached-password check. */
  ZITADEL_PASSWORD_CHECK_KEY: string;
  /** Signs Zitadel's login events to the API. */
  ZITADEL_LOGIN_EVENTS_KEY: string;
}

export interface ConfigureOptions {
  /** Zitadel's public URL (the issuer), e.g. https://auth.laganda.localhost */
  baseUrl: string;
  token: string;
  /** Replaces ${VAR} in the desired configuration. */
  variables: ReadonlyMap<string, string>;
  /** USER_SIGNUP: self-registration on (open) or off (invite_only). */
  userSignup: "open" | "invite_only";
  /** PASSWORD_BREACH_CHECK: off removes the executions (the target stays). Default on. */
  passwordBreachCheck?: "on" | "off";
  /** Secrets from an earlier run; reused so a rerun does not rotate them. */
  existing?: {
    webClientId?: string | undefined;
    webClientSecret?: string | undefined;
    apiToken?: string | undefined;
    loginToken?: string | undefined;
  };
  desired?: DesiredConfig;
  log?: (message: string) => void;
  fetch?: typeof fetch;
}

export class ZitadelError extends Error {
  readonly status: number;
  /** gRPC status code from the body (9 = failed precondition, e.g. "no changes"). */
  readonly code: number | undefined;
  constructor(method: string, path: string, status: number, body: string) {
    super(`Zitadel ${method} ${path} failed (${status}): ${body.slice(0, 500)}`);
    this.name = "ZitadelError";
    this.status = status;
    try {
      this.code = (JSON.parse(body) as { code?: number }).code;
    } catch {
      this.code = undefined;
    }
  }
}

/** Settings an installation may leave out: the product's name and the app's URL scheme (ADR 0071). */
const DEFAULTS: Readonly<Record<string, string>> = {
  PRODUCT_NAME,
  APP_SCHEME: "laganda",
};

function substitute<T>(value: T, variables: ReadonlyMap<string, string>): T {
  return JSON.parse(
    JSON.stringify(value).replace(/\$\{([A-Z0-9_]+)\}/g, (whole, name: string) => {
      const v = variables.get(name) || DEFAULTS[name];
      if (v === undefined) throw new Error(`infra/zitadel: ${name} is not set`);
      return v.replace(/\/$/, "");
    }),
  ) as T;
}

export function loadDesiredConfig(variables: ReadonlyMap<string, string>): DesiredConfig {
  const raw = JSON.parse(readFileSync(join(zitadelConfigDir, "laganda.json"), "utf8")) as Json;
  delete raw.$comment;
  return substitute(raw as unknown as DesiredConfig, variables);
}

/**
 * Custom login texts per language: infra/zitadel/login-texts/<lang>.json
 * (sections of the v1 login texts) or login-v2-texts/<lang>.json (the login
 * UI v2's message tree).
 */
export function loadLoginTexts(
  dir: "login-texts" | "login-v2-texts",
  languages: string[],
  variables: ReadonlyMap<string, string>,
): Map<string, Json> {
  const texts = new Map<string, Json>();
  for (const lang of languages) {
    const file = join(zitadelConfigDir, dir, `${lang}.json`);
    if (existsSync(file)) {
      texts.set(lang, substitute(JSON.parse(readFileSync(file, "utf8")) as Json, variables));
    }
  }
  return texts;
}

/** Zitadel's JSON returns 64-bit numbers as strings. */
const normalise = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) => (typeof v === "number" ? String(v) : v));

/** The same JSON whatever the key order (Zitadel returns structs with sorted keys). */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );

/** Every desired field already has this value (is an update needed?). */
function sameValues(desired: Json, current: Json | undefined): boolean {
  if (!current) return false;
  return Object.entries(desired).every(([k, v]) => normalise(v) === normalise(current[k]));
}

export type Api = <T = Json>(method: string, path: string, body?: unknown) => Promise<T>;

const zitadelApi =
  (base: string, token: string, doFetch: typeof fetch): Api =>
  async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await doFetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "Accept-Language": "en",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    if (!res.ok) throw new ZitadelError(method, path, res.status, text);
    return (text ? JSON.parse(text) : {}) as T;
  };

export async function configureZitadel(options: ConfigureOptions): Promise<{
  changes: string[];
  outputs: ConfigureOutputs;
}> {
  const base = options.baseUrl.replace(/\/$/, "");
  const doFetch = options.fetch ?? fetch;
  const desired = options.desired ?? loadDesiredConfig(options.variables);
  const changes: string[] = [];
  const changed = (message: string) => {
    changes.push(message);
    options.log?.(message);
  };

  const api = zitadelApi(base, options.token, doFetch);
  /** PUT a policy; Zitadel answers "no changes" (400 / code 9) when nothing differs. */
  const putPolicy = async (path: string, body: Json, label: string, current?: Json) => {
    if (sameValues(body, current)) return;
    try {
      await api("PUT", path, body);
      changed(`${label} updated`);
    } catch (error) {
      if (error instanceof ZitadelError && error.status === 400 && error.code === 9) return;
      throw error;
    }
  };

  // Project.
  const projects = await api<{ result?: { id: string; name: string }[] }>(
    "POST",
    "/management/v1/projects/_search",
    {
      queries: [{ nameQuery: { name: desired.project.name, method: "TEXT_QUERY_METHOD_EQUALS" } }],
    },
  );
  let projectId = projects.result?.[0]?.id;
  if (!projectId) {
    ({ id: projectId } = await api<{ id: string }>("POST", "/management/v1/projects", {
      name: desired.project.name,
      projectRoleAssertion: false,
      projectRoleCheck: false,
      hasProjectCheck: false,
    }));
    changed(`project ${desired.project.name} created`);
  }

  // Applications.
  const { result: apps = [] } = await api<{
    result?: {
      id: string;
      name: string;
      oidcConfig?: Json & { clientId: string };
      apiConfig?: { clientId: string };
    }[];
  }>("POST", `/management/v1/projects/${projectId}/apps/_search`, {});
  const clientIds: Record<string, string> = {};
  let webClientSecret = options.existing?.webClientSecret;

  for (const [name, app] of Object.entries(desired.apps)) {
    const current = apps.find((a) => a.name === name);
    if (app.type === "api") {
      if (current) {
        clientIds[name] = current.apiConfig?.clientId ?? "";
      } else {
        const created = await api<{ clientId: string }>(
          "POST",
          `/management/v1/projects/${projectId}/apps/api`,
          {
            name,
            authMethodType: app.authMethodType,
          },
        );
        clientIds[name] = created.clientId;
        changed(`app ${name} created`);
      }
      continue;
    }
    const oidc: Json = {
      redirectUris: app.redirectUris ?? [],
      postLogoutRedirectUris: app.postLogoutRedirectUris ?? [],
      responseTypes: ["OIDC_RESPONSE_TYPE_CODE"],
      grantTypes: ["OIDC_GRANT_TYPE_AUTHORIZATION_CODE", "OIDC_GRANT_TYPE_REFRESH_TOKEN"],
      appType: app.appType,
      authMethodType: app.authMethodType,
      version: "OIDC_VERSION_1_0",
      // JWT access tokens let the API validate locally (JWKS), without introspection.
      accessTokenType: "OIDC_TOKEN_TYPE_JWT",
      accessTokenRoleAssertion: false,
      idTokenRoleAssertion: false,
      idTokenUserinfoAssertion: true,
      devMode: false,
      clockSkew: "0s",
      additionalOrigins: [],
      skipNativeAppSuccessPage: true,
      backChannelLogoutUri: "",
      // An empty base URI: the instance's login UI v2 (set below).
      loginVersion: desired.loginVersion === "v1" ? { loginV1: {} } : { loginV2: { baseUri: "" } },
    };
    if (!current) {
      const created = await api<{ appId: string; clientId: string; clientSecret?: string }>(
        "POST",
        `/management/v1/projects/${projectId}/apps/oidc`,
        { name, ...oidc },
      );
      clientIds[name] = created.clientId;
      if (name === "web") webClientSecret = created.clientSecret;
      changed(`app ${name} created`);
      continue;
    }
    clientIds[name] = current.oidcConfig?.clientId ?? "";
    await putPolicy(
      `/management/v1/projects/${projectId}/apps/${current.id}/oidc_config`,
      oidc,
      `app ${name}`,
      current.oidcConfig,
    );
    // The secret is only shown once; make a new one if we do not have it.
    if (
      name === "web" &&
      app.authMethodType !== "OIDC_AUTH_METHOD_TYPE_NONE" &&
      (!webClientSecret || options.existing?.webClientId !== clientIds[name])
    ) {
      ({ clientSecret: webClientSecret } = await api<{ clientSecret: string }>(
        "POST",
        `/management/v1/projects/${projectId}/apps/${current.id}/oidc_config/_generate_client_secret`,
        {},
      ));
      changed("app web: new client secret");
    }
  }

  // Machine users with an access token each: the API's (deleting Zitadel
  // sessions when a session is revoked) and the login UI v2's.
  const ensureMachineUser = async (
    spec: MachineUser,
    existingToken: string | undefined,
  ): Promise<string> => {
    const users = await api<{ result?: { id: string }[] }>("POST", "/management/v1/users/_search", {
      queries: [{ userNameQuery: { userName: spec.userName, method: "TEXT_QUERY_METHOD_EQUALS" } }],
    });
    let userId = users.result?.[0]?.id;
    let token = existingToken;
    if (!userId) {
      ({ userId } = await api<{ userId: string }>("POST", "/management/v1/users/machine", {
        userName: spec.userName,
        name: spec.name,
        accessTokenType: "ACCESS_TOKEN_TYPE_BEARER",
      }));
      changed(`machine user ${spec.userName} created`);
      token = undefined;
    }
    const members = await api<{ result?: { userId: string; roles: string[] }[] }>(
      "POST",
      "/admin/v1/members/_search",
      { queries: [{ userIdQuery: { userId } }] },
    );
    const member = members.result?.find((m) => m.userId === userId);
    if (!member) {
      await api("POST", "/admin/v1/members", { userId, roles: spec.instanceRoles });
      changed(`machine user ${spec.userName}: roles ${spec.instanceRoles.join(", ")}`);
    } else if (
      JSON.stringify([...member.roles].sort()) !== JSON.stringify([...spec.instanceRoles].sort())
    ) {
      await api("PUT", `/admin/v1/members/${userId}`, { roles: spec.instanceRoles });
      changed(`machine user ${spec.userName}: roles updated`);
    }
    // A token kept from an earlier run may belong to a user deleted since, or
    // a run may have stopped after Zitadel issued a new one: check it.
    if (token) {
      const check = await doFetch(`${base}/auth/v1/users/me`, {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      });
      if (check.status === 401) token = undefined;
      else if (!check.ok)
        throw new ZitadelError("GET", "/auth/v1/users/me", check.status, await check.text());
    }
    if (!token) {
      ({ token } = await api<{ token: string }>("POST", `/management/v1/users/${userId}/pats`, {
        expirationDate: new Date(Date.now() + 365 * 86_400_000).toISOString(),
      }));
      changed(`machine user ${spec.userName}: new access token`);
    }
    return token;
  };
  const apiToken = await ensureMachineUser(desired.serviceUser, options.existing?.apiToken);
  const loginToken =
    desired.loginVersion === "v2"
      ? await ensureMachineUser(desired.loginUser, options.existing?.loginToken)
      : undefined;

  // Instance-wide policies.
  const login = await api<{ policy?: Json }>("GET", "/admin/v1/policies/login");
  await putPolicy(
    "/admin/v1/policies/login",
    { ...desired.loginPolicy, allowRegister: options.userSignup === "open" },
    "login policy",
    login.policy,
  );
  const complexity = await api<{ policy?: Json }>("GET", "/admin/v1/policies/password/complexity");
  await putPolicy(
    "/admin/v1/policies/password/complexity",
    desired.passwordComplexity,
    "password policy",
    complexity.policy,
  );
  // Lockout cannot be changed instance-wide through the REST API in Zitadel v4;
  // the organisation (where people sign up) gets its own policy instead.
  const lockout = await api<{ policy?: Json & { isDefault?: boolean } }>(
    "GET",
    "/management/v1/policies/lockout",
  );
  if (lockout.policy?.isDefault) {
    await api("POST", "/management/v1/policies/lockout", desired.lockout);
    changed("lockout policy created");
  } else {
    await putPolicy(
      "/management/v1/policies/lockout",
      desired.lockout,
      "lockout policy",
      lockout.policy,
    );
  }
  const oidcSettings = await api<{ settings?: Json }>("GET", "/admin/v1/settings/oidc");
  await putPolicy(
    "/admin/v1/settings/oidc",
    desired.oidcSettings,
    "token lifetimes",
    oidcSettings.settings,
  );
  const domain = await api<{ policy?: Json }>("GET", "/admin/v1/policies/domain");
  await putPolicy(
    "/admin/v1/policies/domain",
    desired.domainPolicy,
    "domain policy",
    domain.policy,
  );

  // Branding (preview, then activate).
  const label = await api<{ policy?: Json }>("GET", "/admin/v1/policies/label/_preview");
  if (!sameValues(desired.branding, label.policy)) {
    await putPolicy("/admin/v1/policies/label", desired.branding, "branding");
    await api("POST", "/admin/v1/policies/label/_activate", {});
  }
  // The mark on the login pages. A login page without it still works, so a
  // failure is said and does not stop the rest.
  if (!label.policy?.logoUrl || !label.policy.logoUrlDark) {
    try {
      const logo = readFileSync(join(zitadelConfigDir, "branding", "logo.png"));
      for (const path of ["logo", "logo/dark"]) {
        const form = new FormData();
        form.append("file", new Blob([logo], { type: "image/png" }), "logo.png");
        const response = await doFetch(`${base}/assets/v1/instance/policy/label/${path}`, {
          method: "POST",
          headers: { authorization: `Bearer ${options.token}` },
          body: form,
        });
        if (!response.ok) {
          throw new ZitadelError("POST", path, response.status, await response.text());
        }
      }
      await api("POST", "/admin/v1/policies/label/_activate", {});
      changed("logo uploaded");
    } catch (error) {
      options.log?.(`The logo for the login pages could not be uploaded: ${String(error)}`);
    }
  }

  // Nobody creates an organisation of their own: Zitadel's older login pages,
  // which its emails lead to, offer it to everyone unless it is turned off.
  const restrictions = await api<{
    allowedLanguages?: string[];
    disallowPublicOrgRegistration?: boolean;
  }>("GET", "/admin/v1/restrictions");
  if (!restrictions.disallowPublicOrgRegistration) {
    await api("PUT", "/admin/v1/restrictions", { disallowPublicOrgRegistration: true });
    changed("registration of organisations: closed");
  }

  // Languages and login texts.
  if (
    JSON.stringify(restrictions.allowedLanguages ?? []) !==
    JSON.stringify(desired.languages.allowed)
  ) {
    await api("PUT", "/admin/v1/restrictions", {
      allowedLanguages: { list: desired.languages.allowed },
    });
    changed(`languages: ${desired.languages.allowed.join(", ")}`);
  }
  const defaultLanguage = await api<{ language?: string }>("GET", "/admin/v1/languages/default");
  if (defaultLanguage.language !== desired.languages.default) {
    await api("PUT", `/admin/v1/languages/default/${desired.languages.default}`, {});
    changed(`default language: ${desired.languages.default}`);
  }
  if (desired.loginVersion === "v1") {
    for (const [language, sections] of loadLoginTexts(
      "login-texts",
      desired.languages.allowed,
      options.variables,
    )) {
      const current = await api<{ customText?: Json }>("GET", `/admin/v1/text/login/${language}`);
      const differs = Object.entries(sections).some(
        ([section, texts]) =>
          !sameValues(texts as Json, current.customText?.[section] as Json | undefined),
      );
      if (!differs) continue;
      await api("PUT", `/admin/v1/text/login/${language}`, sections);
      changed(`login texts (${language}) updated`);
    }
  } else {
    // Login UI v2: our texts as hosted translations, merged over its own
    // (Swedish is not in its build: the whole Swedish text is ours, ADR 0005).
    for (const [locale, translations] of loadLoginTexts(
      "login-v2-texts",
      desired.languages.allowed,
      options.variables,
    )) {
      // 404 until the first PUT for that locale.
      const current = await api<{ translations?: Json }>(
        "GET",
        `/v2/settings/hosted_login_translation?instance=true&locale=${locale}&ignoreInheritance=true`,
      ).catch((error: unknown): { translations?: Json } => {
        if (error instanceof ZitadelError && error.status === 404) return {};
        throw error;
      });
      if (canonical(translations) === canonical(current.translations ?? {})) continue;
      await api("PUT", "/v2/settings/hosted_login_translation", {
        instance: true,
        locale,
        translations,
      });
      changed(`login texts (${locale}) updated`);
    }
  }

  await configureMail(api, options.variables, changed);

  // Login UI version for the whole instance (apps choose theirs above). The
  // login UI v2 runs under Zitadel's public name (Caddy routes /ui/v2/login).
  const features = await api<{ loginV2?: { required?: boolean; baseUri?: string } }>(
    "GET",
    "/v2/features/instance",
  );
  const requireV2 = desired.loginVersion === "v2";
  const issuer = (options.variables.get("AUTH_ISSUER") ?? options.baseUrl).replace(/\/$/, "");
  const baseUri = requireV2 ? `${issuer}/ui/v2/login/` : (features.loginV2?.baseUri ?? "");
  if (
    (features.loginV2?.required ?? false) !== requireV2 ||
    (requireV2 && features.loginV2?.baseUri !== baseUri)
  ) {
    await api("PUT", "/v2/features/instance", { loginV2: { required: requireV2, baseUri } });
    changed(`login UI ${desired.loginVersion} for the instance`);
  }

  const passwordCheckKey = await configurePasswordCheck(
    api,
    desired.passwordCheck,
    options.passwordBreachCheck ?? "on",
    changed,
  );
  const loginEventsKey = await configureLoginEvents(api, desired.loginEvents, changed);

  return {
    changes,
    outputs: {
      AUTH_PROJECT_ID: projectId,
      AUTH_WEB_CLIENT_ID: clientIds.web ?? "",
      ...(webClientSecret ? { AUTH_WEB_CLIENT_SECRET: webClientSecret } : {}),
      AUTH_MOBILE_CLIENT_ID: clientIds.mobile ?? "",
      ZITADEL_API_TOKEN: apiToken,
      ...(loginToken ? { ZITADEL_LOGIN_TOKEN: loginToken } : {}),
      ZITADEL_PASSWORD_CHECK_KEY: passwordCheckKey,
      ZITADEL_LOGIN_EVENTS_KEY: loginEventsKey,
    },
  };
}

interface SmtpConfig {
  id: string;
  description?: string;
  senderAddress?: string;
  senderName?: string;
  tls?: boolean;
  host?: string;
  user?: string;
  state?: string;
}

/**
 * The mail server Zitadel sends through (verification, password reset), from
 * the same settings as the apps. Its own ZITADEL_DEFAULTINSTANCE_SMTP… settings
 * are not enough: they are read only when the instance is created, and the
 * user and password in them are not stored. Without SMTP_HOST_INTERNAL
 * nothing is changed.
 *
 * A change makes a new configuration instead of updating the old one: an
 * update with a password fails halfway in Zitadel 4.19 (its projection
 * smtp_configs6), and mail keeps going out with the old settings.
 */
export async function configureMail(
  api: Api,
  variables: ReadonlyMap<string, string>,
  changed: (message: string) => void,
): Promise<void> {
  const server = variables.get("SMTP_HOST_INTERNAL");
  const senderAddress = variables.get("MAIL_FROM_ADDRESS");
  if (!server || !senderAddress) return;
  const user = variables.get("SMTP_USER") ?? "";
  const password = variables.get("SMTP_PASSWORD") ?? "";
  // Zitadel never shows the password: a keyed fingerprint tells whether it changed.
  const fingerprint = createHmac("sha256", variables.get("ZITADEL_MASTERKEY") ?? "")
    .update(password)
    .digest("hex")
    .slice(0, 16);
  const desired = {
    description: `auth:configure ${fingerprint}`,
    senderAddress,
    senderName: variables.get("PRODUCT_NAME") || PRODUCT_NAME,
    tls: variables.get("SMTP_TLS") !== "false",
    host: `${server}:${variables.get("SMTP_PORT_INTERNAL") || "587"}`,
    user,
  };
  const { result = [] } = await api<{ result?: SmtpConfig[] }>(
    "POST",
    "/admin/v1/smtp/_search",
    {},
  );
  // Zitadel leaves out false and empty values.
  const same = result.find((config) => sameValues(desired, { tls: false, user: "", ...config }));
  if (same?.state === "SMTP_CONFIG_ACTIVE") return;
  const { id } =
    same ?? (await api<SmtpConfig>("POST", "/admin/v1/smtp", { ...desired, password }));
  await api("POST", `/admin/v1/smtp/${id}/_activate`, {});
  // The ones it replaces, with their passwords.
  for (const old of result) {
    if (old.id !== id) await api("DELETE", `/admin/v1/smtp/${old.id}`);
  }
  changed("mail server and sender updated");
}

interface Target {
  id: string;
  name: string;
  endpoint: string;
  timeout: string;
  restWebhook?: { interruptOnError?: boolean };
  signingKey: string;
}

/** What calls a target: a request before Zitadel runs it, or an event after it happened. */
type Condition = { request: { method: string } } | { event: { event: string } };

interface TargetConfig {
  name: string;
  endpoint: string;
  timeout: string;
  /** Zitadel stops the request when the target refuses it. */
  interruptOnError: boolean;
  /** The conditions that call it, by name, and how a name is written. */
  names: string[];
  condition: (name: string) => Condition;
}

/** A target our API serves, by name. */
const findTarget = async (api: Api, name: string) =>
  (
    await api<{ targets?: Target[] }>("POST", "/v2/actions/targets/search", {
      filters: [{ targetNameFilter: { targetName: name, method: "TEXT_FILTER_METHOD_EQUALS" } }],
    })
  ).targets?.[0];

/** The requests and events that call the target now. */
const calledFor = async (api: Api, targetId: string): Promise<string[]> => {
  const { executions = [] } = await api<{
    executions?: {
      condition?: { request?: { method?: string }; event?: { event?: string } };
      targets?: string[];
    }[];
  }>("POST", "/v2/actions/executions/search", {
    filters: [{ targetFilter: { targetId } }],
    pagination: { limit: 200 },
  });
  return executions.flatMap((e) => e.condition?.request?.method ?? e.condition?.event?.event ?? []);
};

/** A webhook target and an execution per name; returns its signing key. */
async function configureTarget(
  api: Api,
  desired: TargetConfig,
  label: string,
  changed: (message: string) => void,
): Promise<string> {
  const spec = {
    name: desired.name,
    endpoint: desired.endpoint,
    timeout: desired.timeout,
    restWebhook: { interruptOnError: desired.interruptOnError },
  };
  let target = await findTarget(api, desired.name);
  if (!target) {
    const created = await api<{ id: string; signingKey: string }>(
      "POST",
      "/v2/actions/targets",
      spec,
    );
    target = { ...spec, ...created };
    changed(`${label}: target created`);
  } else if (
    target.endpoint !== spec.endpoint ||
    target.timeout !== spec.timeout ||
    (target.restWebhook?.interruptOnError ?? false) !== desired.interruptOnError
  ) {
    await api("POST", `/v2/actions/targets/${target.id}`, spec);
    changed(`${label}: target updated`);
  }

  const current = new Set(await calledFor(api, target.id));
  const wanted = new Set(desired.names);
  const setTargets = (name: string, targets: string[]) =>
    api("PUT", "/v2/actions/executions", { condition: desired.condition(name), targets });
  const added = [...wanted].filter((name) => !current.has(name));
  const removed = [...current].filter((name) => !wanted.has(name));
  for (const name of added) await setTargets(name, [target.id]);
  for (const name of removed) await setTargets(name, []);
  if (added.length + removed.length > 0) changed(`${label}: called for ${wanted.size}`);
  return target.signingKey;
}

/**
 * The breached-password check (S.1 part A, ADR 0005): called for the requests
 * that set a password; returns the signing key. A webhook: Zitadel stops the
 * request when the target refuses it, and never takes a changed request from it.
 */
export const configurePasswordCheck = (
  api: Api,
  desired: DesiredConfig["passwordCheck"],
  state: "on" | "off",
  changed: (message: string) => void,
): Promise<string> =>
  configureTarget(
    api,
    {
      ...desired,
      interruptOnError: true,
      names: state === "on" ? desired.methods : [],
      condition: (method) => ({ request: { method } }),
    },
    `password check (${state})`,
    changed,
  );

/** The login events behind the security alerts (S.3): called after they happened. */
export const configureLoginEvents = (
  api: Api,
  desired: DesiredConfig["loginEvents"],
  changed: (message: string) => void,
): Promise<string> =>
  configureTarget(
    api,
    {
      ...desired,
      interruptOnError: false,
      names: desired.events,
      condition: (event) => ({ event: { event } }),
    },
    "login events",
    changed,
  );

/** The breached-password check as Zitadel has it now (`pnpm dev:doctor`). */
export async function readPasswordCheck(options: {
  baseUrl: string;
  token: string;
  fetch?: typeof fetch;
}): Promise<{ methods: number; signingKey: string | undefined }> {
  const api = zitadelApi(options.baseUrl.replace(/\/$/, ""), options.token, options.fetch ?? fetch);
  const raw = JSON.parse(
    readFileSync(join(zitadelConfigDir, "laganda.json"), "utf8"),
  ) as DesiredConfig;
  const target = await findTarget(api, raw.passwordCheck.name);
  if (!target) return { methods: 0, signingKey: undefined };
  return {
    methods: (await calledFor(api, target.id)).length,
    signingKey: target.signingKey,
  };
}
