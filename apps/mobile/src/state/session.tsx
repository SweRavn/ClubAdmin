// SPDX-License-Identifier: AGPL-3.0-only
// The login, the API client and the per-account query cache. On start a
// stored login is restored and its encrypted cache opened, so the last
// screens render before any request (offline too). Logging out, a refused
// refresh token or another account logging in wipes tokens, the cache and
// its key.

import type { ApiClient } from "@laganda/api-client";
import { ID_TOKEN_HEADER } from "@laganda/shared";
import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";
import type { QueryClient } from "@tanstack/react-query";
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import * as Application from "expo-application";
import * as Device from "expo-device";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Platform } from "react-native";

import { startAttendance } from "../api/attendance-outbox.ts";
import { createAppApiClient } from "../api/client.ts";
import {
  clearRecordingFiles,
  flushAllNotes,
  registerMatchNotes,
} from "../api/match-notes-outbox.ts";
import { flushMatches, registerMatches } from "../api/match-outbox.ts";
import { restoreUnsent } from "../api/match-unsent.ts";
import { registerOutbox, restoreWrites } from "../api/outbox.ts";
import { createQueryClient } from "../api/query-client.ts";
import { fetchDevTokens } from "../auth/dev-login.ts";
import { refreshWithZitadel, signInWithZitadel, signOutOfZitadel } from "../auth/oidc.ts";
import { secureStorage } from "../auth/secure-storage.ts";
import { TokenManager, type TokenSet } from "../auth/tokens.ts";
import {
  CACHE_SCHEMA_VERSION,
  type KeyValueStorage,
  openAccountCache,
  wipeAccountCache,
} from "../cache/account-cache.ts";
import { appSettings } from "../cache/settings.ts";
import { wipeTestData } from "../cache/test-data.ts";
import { APP_VERSION, appConfig } from "../config.ts";
import { HAS_TEST_SERVER, serverState } from "../server.ts";
import { unregisterPush } from "./push.ts";
import {
  toProduction as changeToProduction,
  type ToTest,
  toTestServer as changeToTest,
} from "./server-switch.ts";

export type SessionStatus = "starting" | "signedOut" | "signedIn";

/**
 * Signing in again for an action that needs it (ADR 0060): `mfa` for a
 * second factor (`403 mfa-required`), `recent` for a fresh login
 * (`403 reauthentication-required`).
 */
export type StepUpNeed = "mfa" | "recent";
export type StepUpResult = "done" | "cancelled" | "no-second-factor" | "other-account";

export interface Session {
  status: SessionStatus;
  personId: string | null;
  api: ApiClient;
  /** The ward a guardian is viewing as (X-On-Behalf-Of), or null. */
  viewingAs: string | null;
  setViewingAs: (wardId: string | null) => void;
  signIn: () => Promise<"success" | "cancelled">;
  signInAsPersona: (personId: string, mfa: boolean) => Promise<void>;
  /** Signs in again as the same person, with a second factor where needed (ADR 0060). */
  stepUp: (need: StepUpNeed) => Promise<StepUpResult>;
  signOut: () => Promise<void>;
  /** The test server and back (S.4): the app starts again. Only for those with the right. */
  toTestServer: () => Promise<ToTest>;
  toProduction: (back?: { path?: string; wipe?: boolean }) => Promise<void>;
  /** Preferred languages for API calls (set by the locale provider). */
  setAcceptLanguage: (value: string) => void;
}

const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession outside SessionProvider");
  return session;
}

const deviceName = () =>
  [
    Device.modelName,
    Device.osName && Device.osVersion ? `(${Device.osName} ${Device.osVersion})` : "",
  ]
    .filter(Boolean)
    .join(" ");

/** For logs: the kind of error only, since messages can hold storage keys. */
const errorName = (cause: unknown) => (cause instanceof Error ? cause.name : typeof cause);

export function SessionProvider({ children }: { children: ReactNode }) {
  const tokens = useMemo(
    () =>
      new TokenManager(secureStorage, {
        refresh: refreshWithZitadel,
        devTokens: fetchDevTokens,
      }),
    [],
  );
  const [status, setStatus] = useState<SessionStatus>("starting");
  const [personId, setPersonId] = useState<string | null>(null);
  const [cache, setCache] = useState<{ personId: string; storage: KeyValueStorage } | null>(null);
  const [viewingAs, setViewingAsState] = useState<string | null>(null);
  const viewingAsRef = useRef<string | null>(null);
  const acceptLanguageRef = useRef("en");

  const api = useMemo(
    () =>
      createAppApiClient(appConfig.apiUrl, {
        tokens: async (): Promise<TokenSet | null> => (tokens.signedIn ? tokens.current() : null),
        renew: () => tokens.renew(),
        // Revoked elsewhere (/me/sessions): forget the login; onLoginEnded wipes the cache.
        loginEnded: () => void tokens.end(),
        onBehalfOf: () => viewingAsRef.current,
        acceptLanguage: () => acceptLanguageRef.current,
        client: {
          platform: Platform.OS,
          version: Application.nativeApplicationVersion ?? APP_VERSION,
          device: deviceName(),
        },
      }),
    [tokens],
  );

  const enter = useCallback(async (id: string) => {
    // A cache that cannot be opened is only a cache: start over with an empty one.
    const storage = await openAccountCache(id, secureStorage).catch(async (cause: unknown) => {
      console.warn(`Laganda: the cache could not be opened: ${errorName(cause)}`);
      await wipeAccountCache(id, secureStorage);
      return openAccountCache(id, secureStorage);
    });
    setCache({ personId: id, storage });
    const ward = appSettings.viewingAs(id);
    viewingAsRef.current = ward;
    setViewingAsState(ward);
    setPersonId(id);
    setStatus("signedIn");
  }, []);

  const leave = useCallback(async (id: string | null) => {
    if (id) {
      await wipeAccountCache(id, secureStorage);
      appSettings.forget(id);
    }
    viewingAsRef.current = null;
    setViewingAsState(null);
    setCache(null);
    setPersonId(null);
    setStatus("signedOut");
    // Production's login has ended: the test server's data goes too (S.4).
    void wipeTestData();
  }, []);

  useEffect(() => {
    // What a right that ended has left, or an app that no longer knows of a test server (S.4).
    if (serverState.wipeWaits() || !HAS_TEST_SERVER) void wipeTestData();
    let active = true;
    void (async () => {
      try {
        const restored = await tokens.restore();
        if (!active) return;
        if (restored && tokens.personId) {
          await enter(tokens.personId);
          return;
        }
      } catch (cause) {
        // Never left on the loading screen: logging in again always works.
        console.warn(`Laganda: the login could not be restored: ${errorName(cause)}`);
      }
      if (active) setStatus("signedOut");
    })();
    // A refused refresh token (session revoked elsewhere) ends the login here too.
    const unsubscribe = tokens.onLoginEnded(() => {
      void leave(tokens.personId);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [tokens, enter, leave]);

  /** Who the tokens belong to: GET /me (also creates the account on the first login). */
  /** GET /me with a token set: who it is and whether it carries a second factor. */
  const me = useCallback(async (set: TokenSet): Promise<{ personId: string; mfa: boolean }> => {
    const res = await fetch(`${appConfig.apiUrl}/api/v1/me`, {
      headers: {
        authorization: `Bearer ${set.accessToken}`,
        ...(set.idToken ? { [ID_TOKEN_HEADER]: set.idToken } : {}),
        "accept-language": acceptLanguageRef.current,
      },
    });
    if (!res.ok) throw new Error(`me: HTTP ${res.status}`);
    return (await res.json()) as { personId: string; mfa: boolean };
  }, []);

  const whoAmI = useCallback(
    async (set: TokenSet): Promise<string> => (await me(set)).personId,
    [me],
  );

  const switchTo = useCallback(
    async (id: string) => {
      // Another account than the last one: its cache must not survive.
      const previous = personId;
      if (previous && previous !== id) {
        await wipeAccountCache(previous, secureStorage);
        void wipeTestData();
      }
      await enter(id);
    },
    [personId, enter],
  );

  const signIn = useCallback(async () => {
    const result = await signInWithZitadel();
    if (result.kind === "cancelled") return "cancelled" as const;
    const id = await whoAmI(result.tokens);
    await tokens.signedInWith(
      {
        kind: "oidc",
        personId: id,
        refreshToken: result.refreshToken,
        idToken: result.tokens.idToken,
      },
      result.tokens,
    );
    await switchTo(id);
    return "success" as const;
  }, [tokens, whoAmI, switchTo]);

  const signInAsPersona = useCallback(
    async (id: string, mfa: boolean) => {
      const set = await fetchDevTokens(id, mfa);
      await whoAmI(set);
      await tokens.signedInWith({ kind: "dev", personId: id, mfa }, set);
      await switchTo(id);
    },
    [tokens, whoAmI, switchTo],
  );

  const stepUp = useCallback(
    async (need: StepUpNeed): Promise<StepUpResult> => {
      const id = tokens.personId;
      if (!id) return "cancelled";
      if (tokens.kind === "dev") {
        // Development builds: the persona's tokens with a second factor.
        const set = await fetchDevTokens(id, true);
        await tokens.signedInWith({ kind: "dev", personId: id, mfa: true }, set);
        return "done";
      }
      const result = await signInWithZitadel({ reauthenticate: true });
      if (result.kind === "cancelled") return "cancelled";
      const who = await me(result.tokens);
      if (who.personId !== id) {
        // Someone else signed in: keep the session as it was, drop the new login.
        await signOutOfZitadel(result.refreshToken, result.tokens.idToken);
        return "other-account";
      }
      await tokens.signedInWith(
        {
          kind: "oidc",
          personId: id,
          refreshToken: result.refreshToken,
          idToken: result.tokens.idToken,
        },
        result.tokens,
      );
      return need === "mfa" && !who.mfa ? "no-second-factor" : "done";
    },
    [tokens, me],
  );

  const signOut = useCallback(async () => {
    const id = tokens.personId;
    const kind = tokens.kind;
    const refreshToken = tokens.refreshToken;
    const idTokenHint = tokens.idTokenHint;
    // While still logged in: this phone stops getting the person's push notifications.
    if (id) await unregisterPush(api, id);
    await tokens.end();
    await leave(id);
    if (kind === "oidc") await signOutOfZitadel(refreshToken, idTokenHint);
  }, [tokens, leave, api]);

  const toTestServer = useCallback(
    () =>
      changeToTest(tokens, async () => {
        const { data } = await api.GET("/api/v1/me");
        if (!data) throw new Error("no answer");
        return data.testServer === true;
      }),
    [tokens, api],
  );
  const toProduction = useCallback(
    (back?: { path?: string; wipe?: boolean }) => changeToProduction(tokens, back),
    [tokens],
  );

  const setViewingAs = useCallback(
    (wardId: string | null) => {
      viewingAsRef.current = wardId;
      setViewingAsState(wardId);
      if (personId) appSettings.setViewingAs(personId, wardId);
    },
    [personId],
  );

  const setAcceptLanguage = useCallback((value: string) => {
    acceptLanguageRef.current = value;
  }, []);

  const session: Session = {
    status,
    personId,
    api,
    viewingAs,
    setViewingAs,
    signIn,
    signInAsPersona,
    stepUp,
    signOut,
    toTestServer,
    toProduction,
    setAcceptLanguage,
  };

  return (
    <SessionContext.Provider value={session}>
      <QueryLayer key={cache?.personId ?? "signed-out"} cache={cache} api={api}>
        {children}
      </QueryLayer>
    </SessionContext.Provider>
  );
}

/** A fresh query client per account (keyed by person); persisted, encrypted, while signed in. */
function QueryLayer({
  cache,
  api,
  children,
}: {
  cache: { personId: string; storage: KeyValueStorage } | null;
  api: ApiClient;
  children: ReactNode;
}) {
  const [client] = useState<QueryClient>(() => {
    const created = createQueryClient();
    // Before the cache is restored: paused outbox writes resume with these defaults.
    registerOutbox(created, api);
    registerMatches(created, api);
    registerMatchNotes(created, api);
    return created;
  });
  const owner = cache?.personId;
  // Marks taken are sent on leaving the app and with coverage; nothing after signing out (P3.34).
  useEffect(() => startAttendance(client), [client]);
  // What was recorded in a match is sent as soon as there is coverage (P3.22).
  useEffect(
    () =>
      owner
        ? onlineManager.subscribe((online) => {
            if (!online) return;
            flushMatches(client, owner);
            flushAllNotes(client, owner);
          })
        : undefined,
    [client, owner],
  );
  const [persister] = useState(() =>
    cache
      ? createSyncStoragePersister({ storage: cache.storage, key: "queries", throttleTime: 1000 })
      : null,
  );
  // Writes made offline in an earlier run are sent now (in order).
  const restored = () => {
    restoreUnsent(client);
    void client.resumePausedMutations();
    restoreWrites(client);
    clearRecordingFiles();
    if (!owner) return;
    flushMatches(client, owner);
    flushAllNotes(client, owner);
  };
  if (!persister) return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return (
    <PersistQueryClientProvider
      client={client}
      persistOptions={{
        persister,
        maxAge: 30 * 24 * 60 * 60 * 1000,
        // A cache written by another app version (or cache layout) is discarded, not misread.
        buster: `${APP_VERSION}:${CACHE_SCHEMA_VERSION}`,
        dehydrateOptions: {
          // An invitation's lookup has its secret in the key (P3.2): never stored.
          shouldDehydrateQuery: (query) =>
            query.state.status === "success" &&
            !(query.queryKey[0] === "joining" && query.queryKey[1] === "invitation"),
        },
      }}
      onSuccess={restored}
      onError={restored}
    >
      {children}
    </PersistQueryClientProvider>
  );
}
