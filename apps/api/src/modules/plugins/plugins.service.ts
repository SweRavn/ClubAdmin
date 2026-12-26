// SPDX-License-Identifier: AGPL-3.0-only
// The host side of plugins (P2.7, ADR 0051 decisions 3 and 4): a club's
// plugins and their settings, and calls into a plugin with a context that
// holds the club, its validated configuration, decrypted secrets, a clock,
// a logger that refuses personal data, an HTTP client limited to the
// declared hosts and the plugin's state. Calls run outside any transaction
// (a plugin may wait on a remote service); a failed call is audited and
// contained. News sources (plugin API 1.2.0, P3.19) are global: the host
// fetches them for all clubs with a neutral context (no club, no state, no
// secrets) and keeps only the items that pass the contract's checks.

import { request as httpsRequest } from "node:https";

import { audit, type Database, type TenantContext, type Tx } from "@laganda/db";
import {
  acceptNewsItems,
  callPlugin,
  type CheckType,
  CheckTypeSchema,
  type JsonValue,
  NewsFetchOutputSchema,
  type NewsItem,
  type NewsSourceInfo,
  type Plugin,
  PLUGIN_API_VERSION,
  type PluginCallResult,
  type PluginContext,
  type PluginHttpRequest,
  type PluginHttpResponse,
  type Requirement,
  RequirementSchema,
  restrictedHttp,
  safeLogger,
  servesCountry,
  validateConfig,
} from "@laganda/plugin-api";
import type { Logger } from "@laganda/server-kit";
import {
  type BackgroundCheckTypes,
  type ClubPlugin,
  type InstalledPlugin,
  type PutClubPluginInput,
  PutClubPluginSchema,
  z,
} from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import { parseInput } from "../../platform/domain/run.ts";
import type { ClubsService } from "../clubs/index.ts";
import type { PluginRegistry } from "./plugins.registry.ts";
import * as repo from "./plugins.repository.ts";

/** A request as the host sends it: a client certificate resolved from the club's secrets (mTLS). */
export type HostHttpRequest = Omit<PluginHttpRequest, "clientCertificate"> & {
  tls?: { cert: string; key: string; ca?: string };
  /** Aborted when the call into the plugin has ended (its timeout included). */
  signal?: AbortSignal;
};
type Send = (url: string, init: HostHttpRequest) => Promise<PluginHttpResponse>;

const SEND_TIMEOUT_MS = 8_000;

/** The request never left this server: the connection was not made. */
export class RequestNotSentError extends Error {
  override readonly name = "RequestNotSentError";
}

/**
 * A plugin call's result, and whether a request that can change something at
 * the provider may have left this server. `sent: false` is certain: such a
 * request is counted before it is sent, and none can be sent once the call
 * has ended. Only then does the host end a payment or refund without an
 * answer.
 */
export type PluginRunResult<T> = PluginCallResult<T> & {
  sent: boolean;
  /** When the plugin was last turned on or off or its settings changed (not its secrets). */
  configuredAt: Date;
};

/** HTTPS with a client certificate (node:https; fetch has no client certificates). */
export function tlsSend(url: string, init: HostHttpRequest): Promise<PluginHttpResponse> {
  return new Promise((resolve, reject) => {
    const tls = init.tls!;
    const request = httpsRequest(
      url,
      {
        method: init.method ?? "GET",
        headers: init.headers ?? {},
        cert: tls.cert,
        key: tls.key,
        ...(tls.ca ? { ca: tls.ca } : {}),
        timeout: SEND_TIMEOUT_MS,
        ...(init.signal ? { signal: init.signal } : {}),
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          const headers: Record<string, string> = {};
          for (const [key, value] of Object.entries(response.headers)) {
            if (typeof value === "string") headers[key] = value;
            else if (Array.isArray(value)) headers[key] = value.join(", ");
          }
          resolve({
            status: response.statusCode ?? 0,
            headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
        response.on("error", reject);
      },
    );
    // Nothing of the request is written before the TLS handshake is done, so
    // an error before that means it was not sent. A reused connection is open.
    let connected = false;
    request.on("socket", (socket) => {
      if (socket.connecting) socket.once("secureConnect", () => (connected = true));
      else connected = true;
    });
    request.on("timeout", () => request.destroy(new Error("timeout")));
    request.on("error", (error) =>
      reject(connected ? error : new RequestNotSentError("not connected", { cause: error })),
    );
    if (init.body !== undefined) request.write(init.body);
    request.end();
  });
}

/** HTTPS requests with a timeout; the restricted client decides which hosts. */
const fetchSend: Send = async (url, init) => {
  if (init.tls) return tlsSend(url, init);
  const response = await fetch(url, {
    method: init.method ?? "GET",
    headers: init.headers ?? {},
    ...(init.body === undefined ? {} : { body: init.body }),
    signal: AbortSignal.any([
      AbortSignal.timeout(SEND_TIMEOUT_MS),
      ...(init.signal ? [init.signal] : []),
    ]),
    redirect: "error",
  });
  return {
    status: response.status,
    headers: Object.fromEntries(response.headers.entries()),
    body: await response.text(),
  };
};

const secretAad = (clubId: string, pluginId: string, name: string) =>
  `club_plugin_secrets:${clubId}:${pluginId}:${name}`;

const LOCALES = ["sv", "en", "nb"] as const;
const textsIn = (plugin: Plugin, locale: string) =>
  plugin.manifest.texts[(LOCALES as readonly string[]).includes(locale) ? (locale as "sv") : "en"];

/**
 * Whether a plugin is on for a club that has not set it (P2.8, decision 0):
 * the background-check plugin of the club's country is on until the club
 * turns it off on the Tillägg page; other plugins are off until turned on.
 */
export const enabledByDefault = (plugin: Plugin): boolean =>
  plugin.manifest.capabilities.includes("background-checks");

/**
 * Whether clubs turn a plugin on and configure it. A plugin that only reads
 * news sources (P3.19) is not: its sources are global, and a club follows
 * them through its watches instead.
 */
export const clubScoped = (plugin: Plugin): boolean =>
  plugin.manifest.capabilities.some((c) => c !== "news-source");

/** A news source of an installed plugin (P3.19): the plugin's ID and the source's declaration. */
export interface InstalledNewsSource {
  pluginKey: string;
  source: NewsSourceInfo;
}

/** The club ID of the neutral context: news sources belong to no club. */
const NO_CLUB = "00000000-0000-0000-0000-000000000000";

export function installedPlugin(plugin: Plugin): InstalledPlugin {
  const m = plugin.manifest;
  return {
    id: m.id,
    version: m.version,
    publisher: m.publisher,
    licence: m.licence,
    pluginApi: m.pluginApi,
    capabilities: [...m.capabilities],
    regions: [...m.regions],
    data: [...m.data],
    network: [...m.network],
  };
}

/** Who calls a plugin: a person in the club, or a background job in the club. */
export type PluginCaller = TenantContext | { system: string; clubId: string };

export class PluginsService {
  private readonly db: Database;
  private readonly registry: PluginRegistry;
  private readonly clubs: ClubsService;
  private readonly encryption: FieldEncryption;
  private readonly logger: Logger | undefined;
  private readonly send: Send;
  private readonly now: () => Date;
  private readonly timeoutMs: number | undefined;

  constructor(
    db: Database,
    deps: {
      registry: PluginRegistry;
      clubs: ClubsService;
      encryption: FieldEncryption;
      logger?: Logger;
      send?: Send;
      now?: () => Date;
      timeoutMs?: number;
    },
  ) {
    this.db = db;
    this.registry = deps.registry;
    this.clubs = deps.clubs;
    this.encryption = deps.encryption;
    this.logger = deps.logger;
    this.send = deps.send ?? fetchSend;
    this.now = deps.now ?? (() => new Date());
    this.timeoutMs = deps.timeoutMs;
  }

  /** The installation's plugins (operators). */
  installed(): { items: InstalledPlugin[]; pluginApi: string } {
    return { items: this.registry.all().map(installedPlugin), pluginApi: PLUGIN_API_VERSION };
  }

  /** The IDs of the plugins the club has enabled (installed ones only; P2.8: or on by default). */
  enabledPluginIds(context: TenantContext): Promise<string[]> {
    return this.db.withTenant(context, async (tx) => {
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      const rows = new Map((await repo.clubPlugins(tx)).map((r) => [r.pluginId, r.enabled]));
      return this.registry
        .forCountry(club.country)
        .filter(clubScoped)
        .filter((p) => rows.get(p.manifest.id) ?? enabledByDefault(p))
        .map((p) => p.manifest.id);
    });
  }

  /**
   * A background job's view (deadline reminders, P2.7 part C): every active
   * club's enabled, installed plugins, read club by club in the club's
   * context (club_plugins is tenant-scoped).
   */
  async enabledPluginsOfAllClubs(job: string): Promise<{ clubId: string; pluginId: string }[]> {
    const clubIds = await this.db.withSystem(job, {}, (tx) => repo.activeClubIds(tx));
    const out: { clubId: string; pluginId: string }[] = [];
    for (const clubId of clubIds) {
      const rows = await this.db.withSystem(job, { clubId }, (tx) => repo.clubPlugins(tx));
      for (const r of rows) {
        if (r.enabled && this.registry.get(r.pluginId)) out.push({ clubId, pluginId: r.pluginId });
      }
    }
    return out;
  }

  /** The club's enabled, installed plugins, for a job. */
  enabledPluginIdsFor(job: string, clubId: string): Promise<string[]> {
    return this.db.withSystem(job, { clubId }, async (tx) =>
      (await repo.clubPlugins(tx))
        .filter((r) => r.enabled && this.registry.get(r.pluginId))
        .map((r) => r.pluginId),
    );
  }

  /** The plugins for the club's country, with the club's settings (secrets by name only). */
  clubPlugins(context: TenantContext, locale: string): Promise<ClubPlugin[]> {
    return this.db.withTenant(context, async (tx) => {
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      const rows = new Map((await repo.clubPlugins(tx)).map((r) => [r.pluginId, r]));
      const set = await repo.secretNames(tx);
      return this.registry
        .forCountry(club.country)
        .filter(clubScoped)
        .map((plugin) => {
          const row = rows.get(plugin.manifest.id);
          const names = new Set(
            set.filter((s) => s.pluginId === plugin.manifest.id).map((s) => s.name),
          );
          return {
            ...installedPlugin(plugin),
            enabled: row?.enabled ?? enabledByDefault(plugin),
            config: row?.config ?? {},
            configFields: plugin.manifest.config.map((f) => ({
              key: f.key,
              type: f.type,
              label: f.label,
              required: f.required,
              ...(f.options ? { options: f.options } : {}),
              ...(f.pattern ? { pattern: f.pattern } : {}),
              ...(f.maxLength ? { maxLength: f.maxLength } : {}),
            })),
            secrets: plugin.manifest.secrets.map((name) => ({ name, set: names.has(name) })),
            texts: textsIn(plugin, locale),
          };
        });
    });
  }

  /** Enables, disables or configures a plugin for the club; secrets are encrypted with the club's key. */
  async putClubPlugin(
    context: TenantContext,
    pluginId: string,
    input: PutClubPluginInput,
  ): Promise<void> {
    const data = parseInput(PutClubPluginSchema, input);
    const plugin = this.registry.get(pluginId);
    if (!plugin || !clubScoped(plugin)) throw new DomainError("plugin_not_installed");
    const declared = new Set(plugin.manifest.secrets);
    if (Object.keys(data.secrets).some((name) => !declared.has(name))) {
      throw new DomainError("plugin_secret_unknown");
    }
    const config = validateConfig(
      plugin.manifest.config,
      Object.fromEntries(Object.entries(data.config).filter(([, v]) => v !== null)),
    );
    if (!config.ok) throw new DomainError("plugin_config_invalid");
    await this.db.withTenant(context, async (tx) => {
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      if (!servesCountry(plugin, club.country)) throw new DomainError("plugin_wrong_country");
      const before = await repo.clubPlugin(tx, pluginId);
      await repo.upsertClubPlugin(tx, pluginId, data.enabled, config.values);
      const changedSecrets: string[] = [];
      const entries: [string, string | null][] = Object.entries(data.secrets);
      for (const [name, value] of entries) {
        if (value === null) {
          if (await repo.deleteSecret(tx, pluginId, name)) changedSecrets.push(name);
        } else {
          const ciphertext = await this.encryption.encrypt(
            tx,
            context.clubId,
            value,
            secretAad(context.clubId, pluginId, name),
          );
          await repo.setSecret(tx, pluginId, name, ciphertext);
          changedSecrets.push(name);
        }
      }
      const configChanged = JSON.stringify(before?.config ?? {}) !== JSON.stringify(config.values);
      if ((before?.enabled ?? false) !== data.enabled) {
        await audit.record(tx, {
          action: data.enabled ? "plugin.enabled" : "plugin.disabled",
          resourceType: "club",
          resourceId: context.clubId,
          changedFields: [pluginId],
        });
      }
      if (configChanged || changedSecrets.length) {
        await audit.record(tx, {
          action: "plugin.configured",
          resourceType: "club",
          resourceId: context.clubId,
          changedFields: [
            pluginId,
            ...(configChanged ? ["config"] : []),
            ...changedSecrets.map((name) => `secret:${name}`),
          ],
        });
      }
    });
  }

  /** A caller's transaction in the club: a person's, or a background job's. */
  private inClub<T>(context: PluginCaller, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return "system" in context
      ? this.db.withSystem(context.system, { clubId: context.clubId }, fn)
      : this.db.withTenant(context, fn);
  }

  /**
   * Calls an enabled plugin of the club. The settings are read in one short
   * transaction; the call itself runs outside it (each state access is its
   * own short transaction), validated against `schema` and contained. A
   * background job (deadline reminders) calls as `{ system, clubId }`.
   * With `evenIfDisabled`, also a plugin the club has turned off: money
   * under way is followed to its end. Throws a DomainError only before the
   * plugin is called.
   */
  async run<T>(
    context: PluginCaller,
    pluginId: string,
    call: (plugin: Plugin, ctx: PluginContext) => Promise<unknown>,
    schema: z.ZodType<T>,
    options: { evenIfDisabled?: boolean } = {},
  ): Promise<PluginRunResult<T>> {
    const plugin = this.registry.get(pluginId);
    if (!plugin) throw new DomainError("plugin_not_installed");
    const settings = await this.inClub(context, async (tx) => {
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      const row = await repo.clubPlugin(tx, pluginId);
      const enabled = row
        ? row.enabled
        : enabledByDefault(plugin) && servesCountry(plugin, club.country);
      if (!enabled && !(options.evenIfDisabled && row)) throw new DomainError("plugin_disabled");
      // On by default (P2.8): the club's row, which the plugin's state refers to.
      if (!row) await repo.ensureClubPlugin(tx, pluginId);
      const secrets: Record<string, string> = {};
      for (const s of await repo.secrets(tx, pluginId)) {
        secrets[s.name] = await this.encryption.decrypt(
          tx,
          s.value,
          secretAad(context.clubId, pluginId, s.name),
        );
      }
      return {
        club,
        config: row?.config ?? {},
        secrets,
        configuredAt: row?.updatedAt ?? this.now(),
      };
    });
    const state = {
      get: (key: string) =>
        this.inClub(context, (tx) => repo.stateGet(tx, pluginId, key)) as Promise<JsonValue | null>,
      set: (key: string, value: JsonValue) =>
        this.inClub(context, (tx) => repo.stateSet(tx, pluginId, key, value)),
      delete: (key: string) => this.inClub(context, (tx) => repo.stateDelete(tx, pluginId, key)),
    };
    const refused: string[] = [];
    const ended = new AbortController();
    let mayHaveLeft = 0;
    const send: Send = async (url, init) => {
      if (ended.signal.aborted) throw new RequestNotSentError("the call has ended");
      const changes = (init.method ?? "GET") !== "GET";
      if (changes) mayHaveLeft += 1;
      try {
        return await this.send(url, { ...init, signal: ended.signal });
      } catch (error) {
        if (changes && error instanceof RequestNotSentError) mayHaveLeft -= 1;
        throw error;
      }
    };
    const ctx: PluginContext = {
      club: {
        id: context.clubId,
        country: settings.club.country,
        timeZone: settings.club.timeZone,
        locale: settings.club.defaultLocale,
      },
      config: settings.config,
      secrets: settings.secrets,
      now: this.now,
      log: safeLogger((level, event, fields) =>
        this.logger?.[level]({ pluginId, clubId: context.clubId, event, ...fields }, "plugin log"),
      ),
      http: restrictedHttp(
        plugin.manifest.network,
        (url, init) => {
          const { clientCertificate, ...rest } = init;
          if (!clientCertificate) return send(url, rest);
          // mTLS (plugin API 1.1.0): the PEM certificate and key from the club's secrets.
          const cert = settings.secrets[clientCertificate.certSecret];
          const key = settings.secrets[clientCertificate.keySecret];
          const ca = clientCertificate.caSecret
            ? settings.secrets[clientCertificate.caSecret]
            : undefined;
          if (!cert || !key) return Promise.reject(new Error("client certificate not set"));
          return send(url, { ...rest, tls: { cert, key, ...(ca ? { ca } : {}) } });
        },
        (host) => refused.push(host),
      ),
      state,
    };
    const called = await callPlugin(() => call(plugin, ctx), schema, this.timeoutMs);
    // A plugin that goes on after its timeout can send nothing more.
    const result = { ...called, sent: mayHaveLeft > 0, configuredAt: settings.configuredAt };
    ended.abort();
    if (!result.ok || refused.length) {
      this.logger?.warn(
        {
          pluginId,
          clubId: context.clubId,
          error: result.ok ? "plugin_network_refused" : result.error,
          detail: result.ok ? refused.join(",") : result.detail,
          ms: result.ms,
        },
        "plugin call failed",
      );
      await this.inClub(context, (tx) =>
        audit.record(tx, {
          action: "plugin.call_failed",
          resourceType: "club",
          resourceId: context.clubId,
          changedFields: [pluginId, result.ok ? "plugin_network_refused" : result.error],
        }),
      );
    }
    return result;
  }

  /** The background-check types and requirements of the club's enabled plugins (P2.8 builds the screens). */
  async backgroundCheckTypes(
    context: TenantContext,
    locale: string,
  ): Promise<BackgroundCheckTypes> {
    const enabled = await this.enabledPluginIds(context);
    const out: BackgroundCheckTypes = { items: [], requirements: [], unavailable: [] };
    for (const pluginId of enabled) {
      const plugin = this.registry.get(pluginId);
      if (!plugin?.backgroundChecks) continue;
      const result = await this.run(
        context,
        pluginId,
        async (p, ctx) => ({
          types: await p.backgroundChecks!.checkTypes(ctx),
          requirements: await p.backgroundChecks!.requirements(ctx),
        }),
        z.object({ types: z.array(CheckTypeSchema), requirements: z.array(RequirementSchema) }),
      );
      if (!result.ok) {
        out.unavailable.push(pluginId);
        continue;
      }
      const texts = textsIn(plugin, locale);
      const text = (key: string) => texts[key] ?? key;
      out.items.push(
        ...result.value.types.map((t: CheckType) => ({
          pluginId,
          key: t.key,
          name: text(t.name),
          initiator: t.initiator,
          maxAgeDaysWhenPresented: t.maxAgeDaysWhenPresented,
          recheckMonths: t.recheckMonths,
          minAge: t.minAge,
          methods: [...t.methods],
        })),
      );
      out.requirements.push(
        ...result.value.requirements.map((r: Requirement) => ({
          pluginId,
          category: r.category,
          checkType: r.checkType,
          level: r.level,
          basis: text(r.basis),
        })),
      );
    }
    return out;
  }

  // --- News sources (plugin API 1.2.0, P3.19 part A) -----------------------------

  /** Every news source of the installed plugins (static declarations; no call). */
  newsSources(): InstalledNewsSource[] {
    return this.registry.all().flatMap((plugin) =>
      (plugin.newsSources?.sources ?? []).map((source) => ({
        pluginKey: plugin.manifest.id,
        source: { ...source, name: { ...source.name } },
      })),
    );
  }

  /**
   * The current items of one news source, newest first. Sources are global,
   * so the plugin is called with a neutral context: no club, no
   * configuration, no secrets, no state, and an HTTP client limited to the
   * manifest's hosts. Items that break the contract (a link off the declared
   * hosts, an empty or long title, a long or marked-up summary, a repeated
   * guid, more than 50) are dropped and the rest kept; only the plugin key,
   * the source key and counts are logged. A call that fails, times out or
   * answers outside the contract throws `plugin_unavailable`.
   */
  async fetchNews(pluginKey: string, sourceKey: string): Promise<NewsItem[]> {
    const plugin = this.registry.get(pluginKey);
    const news = plugin?.newsSources;
    if (!plugin || !news) throw new DomainError("plugin_not_installed");
    const source = news.sources.find((s) => s.key === sourceKey);
    if (!source) throw new DomainError("not_found");
    const fields = { pluginId: pluginKey, source: sourceKey };
    const refused: string[] = [];
    const ctx: PluginContext = {
      club: { id: NO_CLUB, country: source.country, timeZone: "UTC", locale: "en" },
      config: {},
      secrets: {},
      now: this.now,
      log: safeLogger((level, event, logged) =>
        this.logger?.[level]({ ...fields, event, ...logged }, "plugin log"),
      ),
      http: restrictedHttp(
        plugin.manifest.network,
        (url, init) => {
          // No club, so no client certificate: a news source reads public pages.
          const { clientCertificate: _none, ...rest } = init;
          return this.send(url, rest);
        },
        (host) => refused.push(host),
      ),
      state: {
        get: () => Promise.resolve(null),
        set: () => Promise.reject(new Error("a news source keeps no state")),
        delete: () => Promise.resolve(),
      },
    };
    const result = await callPlugin(
      () => news.fetch(ctx, { source: sourceKey }),
      NewsFetchOutputSchema,
      this.timeoutMs,
    );
    if (!result.ok || refused.length) {
      this.logger?.warn(
        {
          ...fields,
          error: result.ok ? "plugin_network_refused" : result.error,
          detail: result.ok ? refused.join(",") : result.detail,
          ms: result.ms,
        },
        "news source fetch failed",
      );
    }
    if (!result.ok) throw new DomainError("plugin_unavailable");
    const { items, dropped } = acceptNewsItems(result.value.items, plugin.manifest.network);
    const counts = { ...fields, items: items.length, dropped, ms: result.ms };
    if (dropped) this.logger?.warn(counts, "news source fetched, items dropped");
    else this.logger?.info(counts, "news source fetched");
    return items;
  }
}
