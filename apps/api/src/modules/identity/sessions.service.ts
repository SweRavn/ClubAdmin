// SPDX-License-Identifier: AGPL-3.0-only
// Lists and revokes a person's sessions. The web BFF keeps browser sessions
// in Valkey (packages/shared/src/auth/sessions.ts); revoking deletes the BFF
// session (the browser is logged out on its next request) and ends the
// Zitadel session, so the person must log in again there too. Mobile app
// sessions are registered here on their first request (touchMobile). The app
// holds its own tokens, and ending the Zitadel session does not invalidate
// its refresh token (checked against Zitadel in apps/web/e2e), so revoking
// also puts the session on a deny list (revoked-sessions.ts): the AuthGuard
// refuses every token of that Zitadel session from then on, refreshed or not
// (ADR 0028).

import { type ActorContext, audit, type Database } from "@laganda/db";
import { productName } from "@laganda/i18n";
import {
  CLIENT_DEVICE_HEADER,
  CLIENT_PLATFORM_HEADER,
  CLIENT_VERSION_HEADER,
  personSessionsKey,
  SESSION_TTL_SECONDS,
  sessionKey,
  type SessionMetadata,
  type StoredSessionMetadata,
  StoredSessionMetadataSchema,
} from "@laganda/shared";
import type { FastifyRequest } from "fastify";

import { mobileSessionHandle } from "../../platform/http/session-handle.ts";
import type { ValkeyClient } from "../../platform/infra/valkey.ts";
import { insertRevokedSessions, RevokedSessions } from "./revoked-sessions.ts";

export interface ZitadelSessions {
  /** Ends a Zitadel session; ignores sessions that are already gone. */
  end(sessionId: string): Promise<void>;
  /**
   * Ends every Zitadel session of a user (a suspended administrator, P1.15
   * A3), also those the app never saw; tokens issued through them stop
   * working. `beforeEnding` gets the IDs of each batch first. Returns how
   * many were ended.
   */
  endAllOf(
    userId: string,
    beforeEnding: (sessionIds: readonly string[]) => Promise<void>,
  ): Promise<number>;
}

/** Zitadel session API v2 with the laganda-api machine user (IAM_LOGIN_CLIENT). */
export function zitadelSessions(baseUrl: string, token: string): ZitadelSessions {
  return {
    async end(sessionId) {
      const res = await fetch(
        `${baseUrl.replace(/\/$/, "")}/v2/sessions/${encodeURIComponent(sessionId)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: "{}",
        },
      );
      if (!res.ok && res.status !== 404)
        throw new Error(`Zitadel session delete failed: HTTP ${res.status}`);
    },
    async endAllOf(userId, beforeEnding) {
      const base = baseUrl.replace(/\/$/, "");
      const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
      let ended = 0;
      // A page at a time until none is left (each round ends what it found).
      for (let round = 0; round < 20; round++) {
        const res = await fetch(`${base}/v2/sessions/search`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            query: { limit: 100 },
            queries: [{ userIdQuery: { id: userId } }],
          }),
        });
        if (!res.ok) throw new Error(`Zitadel session search failed: HTTP ${res.status}`);
        const body = (await res.json()) as { sessions?: { id?: string }[] };
        const ids = (body.sessions ?? []).flatMap((x) => (x.id ? [x.id] : []));
        if (ids.length === 0) break;
        await beforeEnding(ids);
        for (const id of ids) await this.end(id);
        ended += ids.length;
      }
      return ended;
    },
  };
}

/** How long Zitadel may take to answer a call from a job. */
const ZITADEL_TIMEOUT_MS = 10_000;

/** The deny list's handle of a deleted login: every session of its Zitadel user. */
const loginHandle = (idpSubject: string) => mobileSessionHandle(`user:${idpSubject}`);

export interface ZitadelUsers {
  /** Deletes a Zitadel user; ignores users that are already gone. */
  delete(userId: string): Promise<void>;
}

/**
 * Zitadel user API v2 with the laganda-api machine user (P1.8b: account
 * deletion; `pnpm auth:configure` grants it the user-delete permission).
 */
export function zitadelUsers(baseUrl: string, token: string): ZitadelUsers {
  return {
    async delete(userId) {
      const res = await fetch(
        `${baseUrl.replace(/\/$/, "")}/v2/users/${encodeURIComponent(userId)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(ZITADEL_TIMEOUT_MS),
        },
      );
      if (!res.ok && res.status !== 404)
        throw new Error(`Zitadel user delete failed: HTTP ${res.status}`);
    },
  };
}

/** How often a mobile session's lastSeenAt is written (per API instance and session). */
const TOUCH_INTERVAL_MS = 5 * 60_000;
const TOUCHED_MAX = 50_000;
/**
 * How long one API instance trusts a "not revoked" answer. A revocation
 * reaches the other instances at once through REVOKED_CHANNEL; this bounds
 * the time when that message is lost (Valkey unreachable for a moment).
 */
const NOT_REVOKED_CACHE_MS = 10_000;
/** Valkey channel: the handles of revoked mobile sessions, to every API instance. */
const REVOKED_CHANNEL = "api:sessions-revoked";

export { mobileSessionHandle };

/** What ending an app session also ends: its phone's push notifications (P1.7). */
export interface SessionDevices {
  removeForSession(context: ActorContext, handle: string): Promise<number>;
}

const headerText = (request: FastifyRequest, name: string, max: number) => {
  const value = request.headers[name];
  const text = (Array.isArray(value) ? value[0] : value) ?? "";
  // Printable text only; this is shown back to the person in the session list.
  return text
    .replace(/[^\p{L}\p{N} ._()/,+-]/gu, "")
    .trim()
    .slice(0, max);
};

/** "Pixel 8 (Android 16), app 1.0.0" from the app's headers; never a device identifier. */
export function mobileDevice(request: FastifyRequest): string {
  const device = headerText(request, CLIENT_DEVICE_HEADER, 60);
  const platform = headerText(request, CLIENT_PLATFORM_HEADER, 10);
  const version = headerText(request, CLIENT_VERSION_HEADER, 20);
  const name = device || (platform === "ios" ? "iOS" : platform === "android" ? "Android" : "");
  return [name || `${productName()} app`, version ? `app ${version}` : ""]
    .filter(Boolean)
    .join(", ");
}

export class SessionsService {
  private readonly db: Database;
  private readonly valkey: ValkeyClient;
  private readonly zitadel: ZitadelSessions | undefined;
  /** Mobile session handle → when it may be written again. */
  private readonly touched = new Map<string, number>();
  /** Mobile session handle → until when it is known not to be revoked. */
  private readonly notRevoked = new Map<string, number>();

  private readonly devices: SessionDevices | undefined;
  private readonly revoked: RevokedSessions;
  private subscriber: NonNullable<ValkeyClient> | undefined;

  constructor(
    db: Database,
    valkey: ValkeyClient,
    zitadel: ZitadelSessions | undefined,
    devices?: SessionDevices,
    /** Names this database's deny list in Valkey (databaseName). */
    revokedNamespace = "default",
  ) {
    this.db = db;
    this.valkey = valkey;
    this.zitadel = zitadel;
    this.devices = devices;
    this.revoked = new RevokedSessions(db, valkey, revokedNamespace);
  }

  /** Listens for revocations made on other API instances (forgets their "not revoked"). */
  async start(): Promise<void> {
    if (!this.valkey || this.subscriber) return;
    const subscriber = this.valkey.duplicate({
      connectionName: "laganda-api-sessions",
      lazyConnect: true,
    });
    subscriber.on("error", () => undefined);
    subscriber.on("message", (_channel: string, handles: string) => {
      for (const handle of handles.split(",")) this.forget(handle);
    });
    this.subscriber = subscriber;
    try {
      await subscriber.connect();
      await subscriber.subscribe(REVOKED_CHANNEL);
    } catch {
      // Without pub/sub a revocation reaches other instances within NOT_REVOKED_CACHE_MS.
    }
  }

  async stop(): Promise<void> {
    const subscriber = this.subscriber;
    this.subscriber = undefined;
    await subscriber?.quit().catch(() => undefined);
  }

  private forget(handle: string): void {
    this.touched.delete(handle);
    this.notRevoked.delete(handle);
  }

  /** Tells every instance (this one included) that these mobile sessions were revoked. */
  private async announceRevoked(handles: readonly string[]): Promise<void> {
    for (const handle of handles) this.forget(handle);
    if (handles.length === 0 || !this.valkey) return;
    await this.valkey.publish(REVOKED_CHANNEL, handles.join(",")).catch(() => 0);
  }

  async list(personId: string): Promise<SessionMetadata[]> {
    if (!this.valkey) return [];
    const entries = await this.valkey.hgetall(personSessionsKey(personId));
    const sessions: SessionMetadata[] = [];
    for (const value of Object.values(entries)) {
      const parsed = StoredSessionMetadataSchema.safeParse(JSON.parse(value));
      if (parsed.success) {
        const { storageId: _secret, ...metadata } = parsed.data;
        sessions.push(metadata);
      }
    }
    return sessions.sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
  }

  /**
   * Revokes one of the acting person's sessions by its handle (audited).
   * Returns false if there is no such session. The database first: when a
   * later step fails, the session is still listed and can be revoked again.
   */
  async revoke(context: ActorContext & { personId: string }, handle: string): Promise<boolean> {
    const personId = context.personId;
    if (!this.valkey) return false;
    const raw = await this.valkey.hget(personSessionsKey(personId), handle);
    if (!raw) return false;
    const metadata = StoredSessionMetadataSchema.safeParse(JSON.parse(raw));
    const mobile = metadata.success && metadata.data.client === "mobile";
    await this.db.withActor(context, async (tx) => {
      if (mobile) await insertRevokedSessions(tx, [handle]);
      await audit.record(tx, { action: "session.revoked", resourceType: "session" });
    });
    const multi = this.valkey.multi().hdel(personSessionsKey(personId), handle);
    if (metadata.success && metadata.data.storageId) multi.del(sessionKey(metadata.data.storageId));
    if (mobile) this.revoked.addTo(multi, [handle]);
    await multi.exec();
    await this.announceRevoked([handle]);
    if (metadata.success && metadata.data.idpSessionId && !metadata.data.devAuth && this.zitadel) {
      await this.zitadel.end(metadata.data.idpSessionId);
    }
    // The phone of an ended app session gets no more push notifications.
    if (mobile && this.devices) await this.devices.removeForSession(context, handle);
    return true;
  }

  /**
   * Revokes every session of a person (account deletion, P1.8b): browser
   * sessions are deleted, app sessions deny-listed, Zitadel sessions ended.
   * Run by the system after the erasure (audited there, not per session).
   * Returns how many sessions there were.
   */
  async revokeAllOf(personId: string): Promise<number> {
    if (!this.valkey) return 0;
    const entries = await this.valkey.hgetall(personSessionsKey(personId));
    const multi = this.valkey.multi().del(personSessionsKey(personId));
    const mobile: string[] = [];
    const idpSessions: string[] = [];
    for (const [handle, value] of Object.entries(entries)) {
      const metadata = StoredSessionMetadataSchema.safeParse(JSON.parse(value));
      if (!metadata.success) continue;
      if (metadata.data.storageId) multi.del(sessionKey(metadata.data.storageId));
      if (metadata.data.client === "mobile") mobile.push(handle);
      if (metadata.data.idpSessionId && !metadata.data.devAuth) {
        idpSessions.push(metadata.data.idpSessionId);
      }
    }
    // The database first: when Valkey fails here, the next try finds them again.
    await this.revoked.store(mobile);
    this.revoked.addTo(multi, mobile);
    await multi.exec();
    await this.announceRevoked(Object.keys(entries));
    if (this.zitadel) {
      for (const id of idpSessions) await this.zitadel.end(id);
    }
    return Object.keys(entries).length;
  }

  /**
   * The login of an erased person (P1.8b), before the erasure takes it off
   * the account: from then on its tokens must not make a new person, neither
   * while the Zitadel user waits to be deleted nor while a token issued just
   * before that is still valid (SEC-003). Kept as long as a session can live.
   */
  async denyLogin(idpSubject: string): Promise<void> {
    const handles = [loginHandle(idpSubject)];
    await this.revoked.store(handles);
    await this.revoked.add(handles);
  }

  /** Whether the login belongs to an erased person (asked before an account is created). */
  isLoginDenied(idpSubject: string): Promise<boolean> {
    return this.revoked.has(loginHandle(idpSubject));
  }

  /**
   * A suspended administrator (P1.15 A3, `compromised`): every app session
   * and device as revokeAllOf, and every Zitadel session of the login, so
   * that a still-valid session cannot simply log in again. Those are
   * deny-listed too: the sessions list is only in Valkey, and may have lost
   * an app session that Zitadel still knows.
   */
  async revokeEverywhere(personId: string, idpSubject: string | null): Promise<void> {
    await this.revokeAllOf(personId);
    if (!this.zitadel || !idpSubject) return;
    await this.zitadel.endAllOf(idpSubject, async (sessionIds) => {
      const handles = sessionIds.map(mobileSessionHandle);
      await this.revoked.store(handles);
      await this.revoked.add(handles);
      await this.announceRevoked(handles);
    });
  }

  /**
   * Whether a mobile app session was revoked (its tokens must be refused).
   * Without an answer from Valkey the database is asked (revoked-sessions.ts);
   * NOT_REVOKED_CACHE_MS limits what that costs.
   */
  async isRevoked(idpSessionId: string): Promise<boolean> {
    const handle = mobileSessionHandle(idpSessionId);
    const now = Date.now();
    if ((this.notRevoked.get(handle) ?? 0) > now) return false;
    if (await this.revoked.has(handle)) return true;
    if (this.notRevoked.size >= TOUCHED_MAX) this.notRevoked.clear();
    this.notRevoked.set(handle, now + NOT_REVOKED_CACHE_MS);
    return false;
  }

  /**
   * Registers or refreshes a mobile app session in the person's session list.
   * Written at most every few minutes per session; never delays the request
   * (errors are ignored: the list is informational).
   */
  touchMobile(
    personId: string,
    idpSessionId: string,
    request: FastifyRequest,
    devAuth: boolean,
  ): void {
    const valkey = this.valkey;
    if (!valkey) return;
    const handle = mobileSessionHandle(idpSessionId);
    const now = Date.now();
    if ((this.touched.get(handle) ?? 0) > now) return;
    if (this.touched.size >= TOUCHED_MAX) this.touched.clear();
    this.touched.set(handle, now + TOUCH_INTERVAL_MS);
    const key = personSessionsKey(personId);
    void (async () => {
      const [revoked, raw] = await Promise.all([
        this.revoked.inValkey(valkey, handle),
        valkey.hget(key, handle),
      ]);
      if (revoked) return;
      const existing = raw ? StoredSessionMetadataSchema.safeParse(JSON.parse(raw)) : null;
      const at = new Date(now).toISOString();
      const metadata: StoredSessionMetadata = {
        id: handle,
        storageId: null,
        createdAt: existing?.success ? existing.data.createdAt : at,
        lastSeenAt: at,
        device: mobileDevice(request),
        idpSessionId,
        devAuth,
        client: "mobile",
      };
      await valkey
        .multi()
        .hset(key, handle, JSON.stringify(metadata))
        .expire(key, SESSION_TTL_SECONDS)
        .exec();
    })().catch(() => {
      this.touched.delete(handle);
    });
  }
}
