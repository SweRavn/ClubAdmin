// SPDX-License-Identifier: AGPL-3.0-only
// The app between production and the test server (S.4, ADR 0086), run as it
// is: the real root layout, login, cache, outbox and check, on a pretend
// phone (secure store, MMKV and files survive a restart) with two pretend
// servers that keep every request they get.
//
// The rule: nothing of production reaches the test server, and production
// gets only GET /me and the refresh of its own login while the test server
// is chosen.

import type * as CryptoModule from "node:crypto";

import type * as OnlineModule from "@tanstack/react-query";
import type * as TestingLibrary from "@testing-library/react-native";
import type * as ReactModule from "react";
import type { ReactElement, ReactNode } from "react";
import type * as ReactNativeModule from "react-native";

import type * as OutboxModule from "./api/outbox.ts";
import type * as ServerModule from "./server.ts";
import type * as SessionModule from "./state/session.tsx";
import type { Session } from "./state/session.tsx";

type Which = "production" | "test";
const HOSTS = {
  production: { api: "api.prod.example", auth: "auth.prod.example", client: "client-prod" },
  test: { api: "api.test.example", auth: "auth.test.example", client: "client-test" },
} as const;

// Every step starts the whole app anew.
jest.setTimeout(60_000);

// --- The phone ------------------------------------------------------------------------------

interface Phone {
  secure: Map<string, string>;
  mmkv: Map<string, Map<string, unknown>>;
  files: Map<string, string>;
  restarts: number;
  lastNotice: unknown;
  noticeListeners: Set<(response: unknown) => void>;
  alerts: { title: string; body: string; buttons: { text: string; onPress?: () => void }[] }[];
  opened: string[];
  extra: Record<string, unknown>;
  failReload: boolean;
  failImageWipe: boolean;
  pushTokens: number;
}
let mockPhone: Phone;
/** Which run of the app may touch the phone: a reload ends the one before for good. */
let mockRun = 0;

jest.mock("expo-secure-store", () => {
  const run = mockRun;
  const alive = <T,>(work: () => T) =>
    run === mockRun ? Promise.resolve(work()) : new Promise<T>(() => undefined);
  return {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
    getItemAsync: (key: string) => alive(() => mockPhone.secure.get(key) ?? null),
    setItemAsync: (key: string, value: string) =>
      alive(() => void mockPhone.secure.set(key, value)),
    deleteItemAsync: (key: string) => alive(() => void mockPhone.secure.delete(key)),
  };
});

jest.mock("react-native-mmkv", () => {
  const run = mockRun;
  const nameOf = ({ id, path }: { id: string; path?: string }) => (path ? `${path}/${id}` : id);
  return {
    createMMKV: (config: { id: string; path?: string }) => {
      const store = () => {
        if (run !== mockRun) return new Map<string, unknown>();
        const name = nameOf(config);
        if (!mockPhone.mmkv.has(name)) mockPhone.mmkv.set(name, new Map());
        return mockPhone.mmkv.get(name)!;
      };
      return {
        getString: (k: string) => store().get(k),
        getNumber: (k: string) => store().get(k),
        getBoolean: (k: string) => store().get(k),
        getBuffer: (k: string) => store().get(k),
        set: (k: string, v: unknown) => store().set(k, v),
        remove: (k: string) => store().delete(k),
        clearAll: () => store().clear(),
        getAllKeys: () => [...store().keys()],
      };
    },
    deleteMMKV: (id: string) => {
      if (run !== mockRun) return false;
      for (const name of [...mockPhone.mmkv.keys()])
        if (name === id || name.endsWith(`/${id}`)) mockPhone.mmkv.delete(name);
      return true;
    },
  };
});

jest.mock("expo-file-system", () => {
  const uriOf = (parts: (string | { uri: string })[]) =>
    parts.map((p) => (typeof p === "string" ? p : p.uri).replace(/\/$/, "")).join("/");
  class Directory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = uriOf(parts);
    }
    private inside() {
      return [...mockPhone.files.keys()].filter((f) => f.startsWith(`${this.uri}/`));
    }
    get exists() {
      const path = this.uri.replace("file://", "");
      return this.inside().length > 0 || [...mockPhone.mmkv.keys()].some((k) => k.startsWith(path));
    }
    create() {}
    list() {
      return [];
    }
    delete() {
      for (const f of this.inside()) mockPhone.files.delete(f);
      const path = this.uri.replace("file://", "");
      for (const k of [...mockPhone.mmkv.keys()])
        if (k.startsWith(`${path}/`)) mockPhone.mmkv.delete(k);
    }
  }
  class File {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = uriOf(parts);
    }
    get exists() {
      return mockPhone.files.has(this.uri);
    }
    get size() {
      return mockPhone.files.get(this.uri)?.length ?? 0;
    }
    delete() {
      mockPhone.files.delete(this.uri);
    }
    write(text: string) {
      mockPhone.files.set(this.uri, text);
    }
    createUploadTask(url: string, options: { headers: Record<string, string> }) {
      const body = mockPhone.files.get(this.uri) ?? "";
      return {
        uploadAsync: () =>
          mockAnswer(url, "PUT", options.headers, body).then((r) => ({ status: r.status })),
      };
    }
  }
  return {
    Directory,
    File,
    UploadType: { BINARY_CONTENT: 0 },
    Paths: { cache: { uri: "file:///cache/" }, document: { uri: "file:///document/" } },
  };
});

jest.mock("expo-constants", () => ({
  __esModule: true,
  default: {
    get expoConfig() {
      return { scheme: "laganda", name: "Laganda", extra: mockPhone.extra };
    },
    easConfig: null,
    executionEnvironment: "bare",
    platform: { android: {} },
  },
  ExecutionEnvironment: { Bare: "bare", StoreClient: "storeClient", Standalone: "standalone" },
}));

jest.mock("expo", () => {
  const run = mockRun;
  return {
    ...jest.requireActual<object>("expo"),
    reloadAppAsync: () => {
      if (run !== mockRun) return new Promise(() => undefined);
      if (mockPhone.failReload) return Promise.reject(new Error("no reload"));
      mockPhone.restarts++;
      // The old run ends here: nothing after this line gets to go on.
      return new Promise(() => undefined);
    },
  };
});

jest.mock("expo-crypto", () => {
  const { randomBytes, randomUUID } = jest.requireActual<typeof CryptoModule>("node:crypto");
  return {
    randomUUID,
    getRandomBytes: (n: number) => new Uint8Array(randomBytes(n)),
    getRandomValues: (into: Uint8Array) => into.fill(randomBytes(1)[0] ?? 0),
    digestStringAsync: () => Promise.resolve("digest"),
    CryptoDigestAlgorithm: { SHA256: "SHA-256" },
    CryptoEncoding: { BASE64: "base64" },
  };
});
jest.mock("expo-image", () => ({
  Image: Object.assign(() => null, {
    clearDiskCache: () =>
      mockPhone.failImageWipe ? Promise.reject(new Error("busy")) : Promise.resolve(true),
  }),
}));
jest.mock("react-native-gesture-handler", () => ({
  GestureHandlerRootView: ({ children }: { children: ReactNode }) => children,
}));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);
jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  default: { addEventListener: () => () => undefined, fetch: () => Promise.resolve({}) },
}));
jest.mock("expo-updates", () => ({ isEnabled: false }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("expo-device", () => ({
  isDevice: true,
  modelName: "Phone",
  osName: "Android",
  osVersion: "16",
}));
jest.mock("expo-localization", () => ({
  getLocales: () => [{ languageTag: "sv-SE" }],
  getCalendars: () => [{ timeZone: "Europe/Stockholm" }],
}));

jest.mock("expo-notifications", () => ({
  AndroidImportance: { DEFAULT: 3 },
  PermissionStatus: { GRANTED: "granted", DENIED: "denied", UNDETERMINED: "undetermined" },
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: () => Promise.resolve(null),
  getPermissionsAsync: () => Promise.resolve({ status: "granted" }),
  requestPermissionsAsync: () => Promise.resolve({ status: "granted" }),
  getExpoPushTokenAsync: () => {
    mockPhone.pushTokens++;
    return Promise.resolve({ data: "ExponentPushToken[production-address]" });
  },
  getLastNotificationResponseAsync: () => Promise.resolve(mockPhone.lastNotice),
  clearLastNotificationResponseAsync: () => {
    mockPhone.lastNotice = null;
    return Promise.resolve();
  },
  addNotificationResponseReceivedListener: (listener: (response: unknown) => void) => {
    mockPhone.noticeListeners.add(listener);
    return { remove: () => mockPhone.noticeListeners.delete(listener) };
  },
  addNotificationReceivedListener: () => ({ remove: () => undefined }),
}));

// The login's browser window: the person logs in at once.
jest.mock("expo-web-browser", () => ({
  maybeCompleteAuthSession: jest.fn(),
  openAuthSessionAsync: (url: string, redirect: string) => {
    const asked = new URL(url);
    void mockAnswer(url, "GET", {}, "");
    const state = asked.searchParams.get("state") ?? "";
    return Promise.resolve({ type: "success", url: `${redirect}?code=code&state=${state}` });
  },
}));

let mockScreen: () => ReactElement | null = () => null;
jest.mock("expo-router", () => {
  const React = jest.requireActual<typeof ReactModule>("react");
  const Stack = Object.assign(() => mockScreen(), { Screen: () => null });
  return {
    Stack,
    Redirect: () => null,
    Link: ({ children }: { children: ReactNode }) => children,
    ThemeProvider: ({ children }: { children: ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    useTheme: () => ({ dark: false, colors: {}, fonts: {} }),
    usePathname: () => "/settings",
    useRootNavigationState: () => ({ key: "root" }),
    useLocalSearchParams: () => ({}),
    useFocusEffect: () => undefined,
    useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
    router: {
      push: (path: string) => {
        mockPhone.opened.push(path);
      },
      replace: jest.fn(),
    },
  };
});

// The cache's timers last for weeks: none of them keeps the tests from ending.
for (const name of ["setTimeout", "setInterval"] as const) {
  const original = globalThis[name] as (...args: unknown[]) => { unref?: () => void };
  globalThis[name] = ((...args: unknown[]) => {
    const timer = original(...args);
    if (typeof args[1] === "number" && args[1] > 10_000) timer.unref?.();
    return timer;
  }) as never;
}

/** Node's own: Expo puts the native modules' in their place whenever it is loaded. */
const web = { fetch, Request, Response, Headers };
let mockFetch: typeof fetch = fetch;

// --- The servers ----------------------------------------------------------------------------

interface Asked {
  host: string;
  method: string;
  path: string;
  /** The whole request as text: address, headers and body. */
  all: string;
  body: string;
  /** Which server the app had chosen when it was sent. */
  chosen: Which;
}
let asked: Asked[] = [];

interface Backend {
  personId: string;
  refresh: string;
  serial: number;
  /** Seconds an access token lasts. */
  expiresIn: number;
  revoked: boolean;
  down: boolean;
  testServer: boolean | undefined;
  /** Refreshes wait for this. */
  gate: Promise<void> | null;
  minimumVersion: string;
  /** Answers that no version of the app can read. */
  broken: boolean;
  entries: Set<string>;
}
let backends: Record<Which, Backend>;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const chosenNow = (): Which =>
  mockPhone.mmkv.get("settings")?.get("server.chosen") === "test" ? "test" : "production";

async function mockAnswer(
  url: string,
  method: string,
  headers: Record<string, string>,
  body: string,
  chosen: Which = chosenNow(),
): Promise<Response> {
  const { host, pathname } = new URL(url);
  asked.push({
    host,
    method,
    path: pathname,
    body,
    chosen,
    all: [method, url, JSON.stringify(headers), body].join("\n"),
  });
  const which = (["production", "test"] as const).find((w) =>
    [HOSTS[w].api, HOSTS[w].auth, `files.${HOSTS[w].api}`].includes(host),
  );
  if (!which) throw new Error(`unknown host ${host}`);
  const server = backends[which];
  if (server.down) throw new TypeError("Network request failed");
  if (host === HOSTS[which].auth) {
    if (pathname.endsWith("openid-configuration"))
      return json(200, {
        issuer: `https://${host}`,
        authorization_endpoint: `https://${host}/oauth/v2/authorize`,
        token_endpoint: `https://${host}/oauth/v2/token`,
        revocation_endpoint: `https://${host}/oauth/v2/revoke`,
      });
    if (pathname.endsWith("/token")) {
      if (server.gate) await server.gate;
      const form = new URLSearchParams(body);
      // Rotation: a refresh token works once.
      if (
        server.revoked ||
        (form.get("grant_type") === "refresh_token" && form.get("refresh_token") !== server.refresh)
      )
        return json(400, { error: "invalid_grant" });
      server.serial++;
      server.refresh = `${which}-refresh-${server.serial}`;
      return json(200, {
        access_token: `${which}-access-${server.serial}`,
        id_token: `${which}-id-${server.serial}`,
        refresh_token: server.refresh,
        expires_in: server.expiresIn,
        token_type: "Bearer",
      });
    }
    return json(200, {});
  }
  if (host.startsWith("files.")) return new Response(null, { status: 200 });
  if (pathname === "/api/v1/meta/client") {
    if (server.broken) return json(200, { apps: 7, features: null });
    const app = {
      minimumVersion: server.minimumVersion,
      recommendedVersion: "0.0.0",
      storeUrl: null,
    };
    return json(200, { features: ["notifications.push"], apps: { ios: app, android: app } });
  }
  const token = /Bearer (.*?)-access-/.exec(JSON.stringify(headers))?.[1];
  if (token !== which || server.revoked) return json(401, {});
  if (pathname === "/api/v1/me")
    return json(200, {
      personId: server.personId,
      mfa: false,
      person: { id: server.personId, displayName: "A B", givenName: "A", familyName: "B" },
      preferences: { locale: "sv", timeZone: null, theme: null },
      ...(server.testServer === undefined ? {} : { testServer: server.testServer }),
    });
  if (pathname === "/api/v1/me/clubs") return json(200, { clubs: [] });
  if (pathname === "/api/v1/me/push-devices") return json(200, { id: "device" });
  if (pathname.endsWith("/entries")) {
    server.entries.add((JSON.parse(body) as { idempotencyKey: string }).idempotencyKey);
    return json(200, { id: "entry", receiptStatus: "missing" });
  }
  if (pathname.endsWith("/receipt-uploads"))
    return json(200, {
      documentId: "document",
      versionId: "version",
      uploadUrl: `https://files.${host}/put`,
      headers: { "content-type": "image/jpeg" },
    });
  return json(200, {});
}

// --- The app --------------------------------------------------------------------------------

const PROD_PERSON = "0199a000-0000-7000-8000-00000000aaaa";
const PROD_CLUB = "0199a000-0000-7000-8001-00000000bbbb";
const PROD_ACTIVITY = "0199a000-0000-7000-8005-00000000cccc";
const PROD_ACTIVITY_2 = "0199a000-0000-7000-8005-00000000cccd";
const TEST_PERSON = "0199a000-0000-7000-8000-00000000dddd";
const INVITATION = "secretsecretsecretsecretsecret12";
const RECEIPT = "file:///document/cash-desk-receipts/a.jpg";
/** Of production; none of it may be seen by the test server. */
const PRODUCTION_ONLY = [
  "production-access",
  "production-refresh",
  "production-id",
  "client-prod",
  "ExponentPushToken",
  PROD_PERSON,
  PROD_CLUB,
  PROD_ACTIVITY,
  PROD_ACTIVITY_2,
  INVITATION,
  "photo of a receipt",
];

interface App {
  rtl: typeof TestingLibrary;
  session: () => Session;
  send: (write: OutboxModule.NewOutboxWrite) => void;
  pending: () => number;
  server: typeof ServerModule;
  setOnline: (online: boolean) => void;
  stop: () => void;
}
let app: App | null = null;

/** Starts the app anew on the same phone, as a reload does. */
function start({ online = true } = {}): App {
  app?.stop();
  mockRun++;
  jest.resetModules();
  mockPhone.noticeListeners.clear();
  const React = jest.requireActual<typeof ReactModule>("react");
  const native = jest.requireActual<typeof ReactNativeModule>("react-native");
  const rtl = jest.requireActual<typeof TestingLibrary>("@testing-library/react-native/pure");
  const { onlineManager } = jest.requireActual<typeof OnlineModule>("@tanstack/react-query");
  onlineManager.setOnline(online);
  jest.spyOn(native.Alert, "alert").mockImplementation((title, body, buttons) => {
    mockPhone.alerts.push({ title, body: body ?? "", buttons: (buttons ?? []) as never });
  });
  const outbox = jest.requireActual<typeof OutboxModule>("./api/outbox.ts");
  const { useSession } = jest.requireActual<typeof SessionModule>("./state/session.tsx");
  const { default: RootLayout } = jest.requireActual<{ default: () => ReactElement }>(
    "./app/_layout.tsx",
  );
  const { ServerChoice } = jest.requireActual<{
    ServerChoice: () => ReactElement;
  }>("./components/test-server.tsx");
  const { usePush } = jest.requireActual<{
    usePush: (api: unknown, personId: string | null, enabled: boolean) => void;
  }>("./state/push.ts");
  let session: Session | null = null;
  let send: App["send"] = () => undefined;
  let pending = 0;
  function Screen() {
    session = useSession();
    send = outbox.useOutbox();
    pending = outbox.usePendingWrites().length;
    usePush(session.api, session.personId, true);
    return React.createElement(ServerChoice);
  }
  mockScreen = () => React.createElement(Screen);
  const run = mockRun;
  const runsFetch: typeof fetch = (...args) =>
    run === mockRun ? mockFetch(...args) : new Promise(() => undefined);
  for (const [name, value] of Object.entries({ ...web, fetch: runsFetch }))
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  const view = rtl.render(React.createElement(RootLayout));
  app = {
    rtl,
    session: () => session!,
    send: (write) => rtl.act(() => send(write)),
    pending: () => pending,
    server: jest.requireActual<typeof ServerModule>("./server.ts"),
    setOnline: (value) => rtl.act(() => onlineManager.setOnline(value)),
    stop: () => {
      view.unmount();
      app = null;
    },
  };
  return app;
}

const until = async (check: () => void) => {
  await app!.rtl.waitFor(check, { timeout: 4000 });
};
/** Long enough for what is under way to be done. */
const settled = () => app!.rtl.act(() => new Promise((resolve) => setTimeout(resolve, 60)));
const signedIn = (a: App) => until(() => expect(a.session().status).toBe("signedIn"));

/** Presses "Byt till testservern" in the settings and answers yes, then starts again. */
async function toTest(a: App, options?: { online?: boolean }): Promise<App> {
  await until(() => expect(a.rtl.screen.getByTestId("server-test")).toBeTruthy());
  const before = mockPhone.restarts;
  a.rtl.fireEvent.press(a.rtl.screen.getByTestId("server-test"));
  a.rtl.act(() => mockPhone.alerts.at(-1)!.buttons.at(-1)!.onPress!());
  await until(() => expect(mockPhone.restarts).toBe(before + 1));
  return start(options);
}
async function back(a: App, options?: { online?: boolean }): Promise<App> {
  const before = mockPhone.restarts;
  a.rtl.fireEvent.press(a.rtl.screen.getByTestId("test-server-back"));
  await until(() => expect(mockPhone.restarts).toBe(before + 1));
  return start(options);
}
/** Logs in on the test server with its own account. */
async function testLogin(a: App): Promise<void> {
  await until(() => expect(a.session().status).toBe("signedOut"));
  await a.rtl.act(async () => {
    await a.session().signIn();
  });
  await signedIn(a);
}

const toHosts = (which: Which) =>
  asked.filter((r) => r.host.endsWith(HOSTS[which].api) || r.host === HOSTS[which].auth);
/** What the test server saw of production; and what production saw while it was not chosen. */
function leaks(): string[] {
  const seen = toHosts("test").flatMap((r) =>
    PRODUCTION_ONLY.filter((secret) => r.all.includes(secret)).map((s) => `${r.path}: ${s}`),
  );
  const other = toHosts("production")
    .filter((r) => r.chosen === "test")
    .filter(
      (r) =>
        !(r.method === "GET" && r.path === "/api/v1/me") &&
        !(r.host === HOSTS.production.auth && /(openid-configuration|\/token)$/.test(r.path)),
    )
    .map((r) => `production: ${r.method} ${r.path}`);
  const foreign = toHosts("production")
    .filter((r) => /test-(access|refresh|id)|client-test/.test(r.all))
    .map((r) => `production got the test server's login: ${r.path}`);
  return [...seen, ...other, ...foreign];
}
const testNames = () => [
  ...[...mockPhone.secure.keys()].filter((k) => k.startsWith("test.")),
  ...[...mockPhone.mmkv.keys()].filter((k) => k.includes("test.")),
  ...[...mockPhone.files.keys()].filter((k) => k.includes("/test.")),
];

const answer = {
  kind: "response",
  activityId: PROD_ACTIVITY,
  personId: PROD_PERSON,
  status: "attending",
} as const;
const cost: OutboxModule.NewOutboxWrite = {
  kind: "cashDeskEntry",
  clubId: PROD_CLUB,
  deskId: "0199a000-0000-7000-8006-00000000eeee",
  entry: {
    kind: "cost",
    date: "2026-12-26",
    amountMinor: 100,
    categoryId: PROD_CLUB,
    text: "Fika",
  },
  receipts: [RECEIPT],
};

let clock = 0;
const realNow = Date.now.bind(Date);
const DAY = 24 * 60 * 60_000;

beforeEach(() => {
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
  clock = 0;
  jest.spyOn(Date, "now").mockImplementation(() => realNow() + clock);
  asked = [];
  const backend = (which: Which, personId: string, testServer?: boolean): Backend => ({
    personId,
    refresh: `${which}-refresh-0`,
    serial: 0,
    expiresIn: 3600,
    revoked: false,
    down: false,
    testServer,
    gate: null,
    minimumVersion: "0.0.0",
    broken: false,
    entries: new Set(),
  });
  backends = {
    production: backend("production", PROD_PERSON, true),
    test: backend("test", TEST_PERSON),
  };
  const addresses = (which: Which) => ({
    apiUrl: `https://${HOSTS[which].api}`,
    authIssuer: `https://${HOSTS[which].auth}`,
    authClientId: HOSTS[which].client,
    authProjectId: `project-${which}`,
  });
  mockPhone = {
    // As an app from before the switch left it: logged in, with its settings.
    secure: new Map([
      [
        "laganda.login",
        JSON.stringify({
          kind: "oidc",
          personId: PROD_PERSON,
          refreshToken: "production-refresh-0",
          idToken: "production-id-0",
        }),
      ],
    ]),
    mmkv: new Map([["settings", new Map([["density", "comfortable"]])]]),
    files: new Map([[RECEIPT, "photo of a receipt"]]),
    restarts: 0,
    lastNotice: null,
    noticeListeners: new Set(),
    alerts: [],
    opened: [],
    extra: {
      variant: "production",
      productName: "Laganda",
      ...addresses("production"),
      testServer: addresses("test"),
    },
    failReload: false,
    failImageWipe: false,
    pushTokens: 0,
  };
  mockFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const chosen = chosenNow();
    const request = input instanceof Request ? input : new Request(String(input), init);
    const headers: Record<string, string> = {};
    request.headers.forEach((value, key) => {
      headers[key] = value;
    });
    return mockAnswer(request.url, request.method, headers, await request.clone().text(), chosen);
  };
});
afterEach(() => {
  app?.stop();
  jest.restoreAllMocks();
});

describe("between production and the test server", () => {
  it("somebody who updates the app is still logged in, on production", async () => {
    const a = start();
    await signedIn(a);
    expect(a.server.SERVER).toBe("production");
    expect(a.session().personId).toBe(PROD_PERSON);
    expect(toHosts("test")).toEqual([]);
    expect(testNames()).toEqual([]);
  });

  it("without the right, or without the addresses, there is no choice", async () => {
    backends.production.testServer = undefined;
    let a = start();
    await signedIn(a);
    await settled();
    expect(a.rtl.screen.queryByTestId("server-test")).toBeNull();
    expect(a.rtl.screen.queryByTestId("test-server-band")).toBeNull();

    backends.production.testServer = true;
    delete mockPhone.extra.testServer;
    // Not even with the choice written on the phone.
    mockPhone.mmkv.get("settings")!.set("server.chosen", "test");
    a = start();
    await signedIn(a);
    await settled();
    expect(a.rtl.screen.queryByTestId("server-test")).toBeNull();
    expect(a.server.SERVER).toBe("production");
    expect(await a.session().toTestServer()).toBe("failed");
    expect(toHosts("test")).toEqual([]);
  });

  it("another variant than production has no test server", async () => {
    mockPhone.extra.variant = "preview";
    const a = start();
    await signedIn(a);
    expect(a.server.HAS_TEST_SERVER).toBe(false);
  });

  it("asks production at the change: a right kept on the phone is not enough", async () => {
    const a = start();
    await until(() => expect(a.rtl.screen.getByTestId("server-test")).toBeTruthy());
    backends.production.testServer = false;
    a.rtl.fireEvent.press(a.rtl.screen.getByTestId("server-test"));
    a.rtl.act(() => mockPhone.alerts.at(-1)!.buttons.at(-1)!.onPress!());
    await until(() => expect(a.rtl.screen.getByTestId("server-message")).toBeTruthy());
    expect(mockPhone.restarts).toBe(0);
    expect(mockPhone.mmkv.get("settings")!.has("server.chosen")).toBe(false);
  });

  it("there and back: nothing of production leaks, and what waited is sent once", async () => {
    let a = start({ online: true });
    await until(() => expect(a.rtl.screen.getByTestId("server-test")).toBeTruthy());
    await until(() => expect(mockPhone.pushTokens).toBe(1));
    a.setOnline(false);
    a.send(answer);
    a.send({ ...answer, activityId: PROD_ACTIVITY_2, status: "not_attending" });
    a.send(cost);
    await until(() => expect(a.pending()).toBe(3));
    a = await toTest(a);
    const question = mockPhone.alerts.at(-1)!;
    expect(question.body).toContain("3 ändringar");
    expect(question.body).toContain("annat lösenord");
    expect(a.server.SERVER).toBe("test");

    await testLogin(a);
    await settled();
    expect(a.session().personId).toBe(TEST_PERSON);
    expect(a.pending()).toBe(0);
    expect(mockPhone.files.has(RECEIPT)).toBe(true);
    // An answer on the test server goes there.
    a.send({ ...answer, activityId: TEST_PERSON, personId: TEST_PERSON });
    await until(() =>
      expect(
        toHosts("test").some((r) => r.method === "PUT" && r.path.includes("/responses/")),
      ).toBe(true),
    );
    // The app has asked production whether the right is left.
    expect(toHosts("production").some((r) => r.chosen === "test" && r.path === "/api/v1/me")).toBe(
      true,
    );
    // Neither asked for a push address nor told anybody one.
    expect(mockPhone.pushTokens).toBe(1);
    expect(toHosts("test").some((r) => r.path.includes("push-devices"))).toBe(false);
    expect(leaks()).toEqual([]);

    a = await back(a);
    expect(a.server.SERVER).toBe("production");
    await signedIn(a);
    expect(a.session().personId).toBe(PROD_PERSON);
    await until(() => expect(a.pending()).toBe(0));
    await until(() => expect(mockPhone.files.has(RECEIPT)).toBe(false));
    const sent = toHosts("production").filter((r) => r.path.includes("/responses/"));
    expect(sent.map((r) => r.path.split("/")[4])).toEqual([PROD_ACTIVITY, PROD_ACTIVITY_2]);
    expect(backends.production.entries.size).toBe(1);
    expect(asked.filter((r) => r.body.includes("photo of a receipt")).map((r) => r.host)).toEqual([
      `files.${HOSTS.production.api}`,
    ]);
    expect(leaks()).toEqual([]);
  });

  it("the same person ID on both servers shares nothing", async () => {
    backends.test.personId = PROD_PERSON;
    let a = start();
    await until(() => expect(a.rtl.screen.getByTestId("server-test")).toBeTruthy());
    a.setOnline(false);
    a.send(answer);
    await until(() => expect(a.pending()).toBe(1));
    a = await toTest(a);
    await testLogin(a);
    await settled();
    expect(a.pending()).toBe(0);
    expect(toHosts("test").some((r) => r.path.includes(PROD_ACTIVITY))).toBe(false);
    const store = (which: string) => [...mockPhone.mmkv.keys()].filter((k) => k.startsWith(which));
    expect(store("/cache/mmkv/")).toEqual([`/cache/mmkv/query-cache-${PROD_PERSON}`]);
    expect(store("/cache/test.mmkv/")).toEqual([
      `/cache/test.mmkv/test.query-cache-${PROD_PERSON}`,
    ]);
    expect(mockPhone.secure.get(`laganda.cache-key.${PROD_PERSON}`)).not.toBe(
      mockPhone.secure.get(`test.laganda.cache-key.${PROD_PERSON}`),
    );
    // Logging out there takes nothing of production's.
    await a.rtl.act(() => a.session().signOut());
    expect(mockPhone.secure.has("laganda.login")).toBe(true);
    expect(mockPhone.secure.has(`laganda.cache-key.${PROD_PERSON}`)).toBe(true);
    a = await back(a);
    await signedIn(a);
    await until(() =>
      expect(toHosts("production").filter((r) => r.path.includes(PROD_ACTIVITY))).toHaveLength(1),
    );
  });

  it("a right taken back: the app goes back, everything of the test server is gone, production is logged in", async () => {
    let a = await toTest(start());
    await testLogin(a);
    mockPhone.files.set("file:///document/test.cash-desk-receipts/b.jpg", "x");
    mockPhone.files.set("file:///cache/test.sheet-music/p/c.pdf", "x");
    mockPhone.files.set("file:///cache/test.training-pictures/p/d.jpg", "x");
    mockPhone.files.set("file:///cache/ImagePicker/e.jpg", "x");
    expect(testNames().length).toBeGreaterThan(3);
    backends.production.testServer = false;
    start();
    await until(() => expect(mockPhone.restarts).toBe(2));
    // Something is in the way the first time.
    mockPhone.failImageWipe = true;
    a = start();
    await signedIn(a);
    await settled();
    expect(mockPhone.mmkv.get("settings")!.get("server.wipe")).toBe(true);
    mockPhone.failImageWipe = false;
    a = start();
    await signedIn(a);
    await until(() => expect(mockPhone.mmkv.get("settings")!.has("server.wipe")).toBe(false));
    expect(testNames()).toEqual([]);
    expect(mockPhone.files.has("file:///cache/ImagePicker/e.jpg")).toBe(false);
    expect(mockPhone.files.has(RECEIPT)).toBe(true);
    expect(a.session().personId).toBe(PROD_PERSON);
    expect(a.rtl.screen.queryByTestId("server-test")).toBeNull();
    expect(leaks()).toEqual([]);
  });

  it("without an answer it stays for seven days, then goes back and clears", async () => {
    let a = await toTest(start());
    await testLogin(a);
    await settled();
    backends.production.down = true;
    clock = 6.5 * DAY;
    a = start();
    await settled();
    expect(a.server.SERVER).toBe("test");
    expect(mockPhone.restarts).toBe(1);
    clock = 7.5 * DAY;
    start();
    await until(() => expect(mockPhone.restarts).toBe(2));
    backends.production.down = false;
    a = start();
    await signedIn(a);
    await until(() => expect(testNames()).toEqual([]));
  });

  it("production's login lives through refreshes on both servers", async () => {
    backends.production.expiresIn = 30; // Always about to expire: refreshed at every question.
    backends.test.expiresIn = 30;
    let a = await toTest(start());
    await testLogin(a);
    for (let day = 1; day <= 3; day++) {
      clock = day * DAY;
      const before = backends.production.serial;
      a = start();
      await signedIn(a);
      await until(() => expect(backends.production.serial).toBeGreaterThan(before));
      await settled();
    }
    expect(a.server.SERVER).toBe("test");
    a = await back(a);
    await signedIn(a);
    await settled();
    expect(a.session().status).toBe("signedIn");
    expect(mockPhone.secure.get("laganda.login")).toContain(backends.production.refresh);
    expect(leaks()).toEqual([]);
  });

  it("a login that ended in production ends the test, and production's data as usual", async () => {
    let a = await toTest(start());
    await testLogin(a);
    backends.production.revoked = true;
    a = start();
    await until(() => expect(mockPhone.restarts).toBe(2));
    a = start();
    await until(() => expect(a.session().status).toBe("signedOut"));
    await until(() => expect(testNames()).toEqual([]));
    expect(mockPhone.secure.has("laganda.login")).toBe(false);
  });

  it("logging out from production clears the test data too", async () => {
    let a = await toTest(start());
    await testLogin(a);
    a = await back(a);
    await signedIn(a);
    expect(testNames().length).toBeGreaterThan(0);
    await a.rtl.act(() => a.session().signOut());
    await until(() => expect(testNames()).toEqual([]));
  });

  it("a refresh on its way is stored before the app starts again", async () => {
    backends.production.expiresIn = 30;
    let a = start();
    await until(() => expect(a.rtl.screen.getByTestId("server-test")).toBeTruthy());
    await settled();
    let open = () => undefined as void;
    backends.production.gate = new Promise((resolve) => (open = resolve));
    // The outbox needs a token in the same moment.
    a.send(answer);
    const change = a.session().toTestServer();
    await settled();
    expect(mockPhone.restarts).toBe(0);
    backends.production.gate = null;
    open();
    await until(() => expect(mockPhone.restarts).toBe(1));
    void change;
    expect(mockPhone.secure.get("laganda.login")).toContain(backends.production.refresh);
    a = start();
    await settled();
    expect(leaks()).toEqual([]);
    a = await back(a);
    await signedIn(a);
    await settled();
    expect(a.session().status).toBe("signedIn");
  });

  it("nothing asks with a token once the change is made", async () => {
    const a = await (async () => {
      const b = start();
      await until(() => expect(b.rtl.screen.getByTestId("server-test")).toBeTruthy());
      return b;
    })();
    void a.session().toTestServer();
    await until(() => expect(mockPhone.restarts).toBe(1));
    const before = asked.length;
    a.send(answer);
    await settled();
    expect(asked.slice(before)).toEqual([]);
    // It is on the phone, and goes out in production.
    let b = start();
    await settled();
    b = await back(b);
    await until(() =>
      expect(toHosts("production").filter((r) => r.path.includes(PROD_ACTIVITY))).toHaveLength(1),
    );
    expect(b.server.SERVER).toBe("production");
    expect(leaks()).toEqual([]);
  });

  it("if the app cannot start again, it goes on where it was", async () => {
    const a = start();
    await until(() => expect(a.rtl.screen.getByTestId("server-test")).toBeTruthy());
    mockPhone.failReload = true;
    expect(await a.session().toTestServer()).toBe("failed");
    expect(mockPhone.mmkv.get("settings")!.has("server.chosen")).toBe(false);
    a.send(answer);
    await until(() =>
      expect(toHosts("production").some((r) => r.path.includes(PROD_ACTIVITY))).toBe(true),
    );
  });

  it("a tapped notice goes back and opens there, also when logged out", async () => {
    let a = await toTest(start());
    await until(() => expect(a.session().status).toBe("signedOut"));
    const notice = {
      notification: {
        request: {
          identifier: "n1",
          content: { data: { link: `/activities/${PROD_ACTIVITY}` } },
        },
      },
    };
    mockPhone.lastNotice = notice;
    for (const listener of mockPhone.noticeListeners) listener(notice);
    await until(() => expect(mockPhone.restarts).toBe(2));
    expect(leaks()).toEqual([]);
    a = start();
    await until(() => expect(mockPhone.opened).toEqual([`/activities/${PROD_ACTIVITY}`]));
    await settled();
    a = start();
    await signedIn(a);
    await settled();
    expect(mockPhone.opened).toHaveLength(1);
    expect(mockPhone.secure.has("laganda.kept-link")).toBe(false);
  });

  it("an invitation link is never looked up there: the app offers to go back", async () => {
    const a = await toTest(start());
    const { redirectSystemPath } = jest.requireActual<{
      redirectSystemPath: (event: { path: string; initial: boolean }) => string | null;
    }>("./app/+native-intent.ts");
    // The login's own way back is let through.
    const login = "laganda://auth/callback?code=x&state=y";
    expect(redirectSystemPath({ path: login, initial: false })).toBe(login);
    for (const link of [
      `laganda://join/${INVITATION}`,
      `https://prod.example/join/${INVITATION}`,
    ]) {
      const count = mockPhone.alerts.length;
      a.rtl.act(() => {
        expect(redirectSystemPath({ path: link, initial: false })).toBeNull();
      });
      await until(() => expect(mockPhone.alerts).toHaveLength(count + 1));
      const [stay] = mockPhone.alerts.at(-1)!.buttons;
      a.rtl.act(() => stay!.onPress!());
    }
    a.rtl.act(() => {
      expect(redirectSystemPath({ path: `/join/${INVITATION}`, initial: true })).toBe("/");
    });
    await until(() => expect(mockPhone.alerts.length).toBeGreaterThan(2));
    a.rtl.act(() => mockPhone.alerts.at(-1)!.buttons.at(-1)!.onPress!());
    await until(() => expect(mockPhone.restarts).toBe(2));
    expect(asked.filter((r) => r.all.includes(INVITATION))).toEqual([]);
    start();
    await until(() => expect(mockPhone.opened).toEqual([`/join/${INVITATION}`]));
    expect(leaks()).toEqual([]);
  });

  it("the band is on the login and over 'update required', named for a screen reader", async () => {
    let a = await toTest(start());
    await until(() => expect(a.session().status).toBe("signedOut"));
    const { screen } = a.rtl;
    expect(screen.getByLabelText("Du är på testservern. Allt här är påhittat.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tillbaka till Laganda" })).toBeTruthy();
    // Large text: the row wraps, and no text is cut to fewer lines.
    expect(screen.getByTestId("test-server-band").props.style).toMatchObject({ flexWrap: "wrap" });
    expect(screen.getByText("Testserver").props.numberOfLines).toBeUndefined();
    expect(screen.getByText("Testserver").props.allowFontScaling).not.toBe(false);

    backends.test.minimumVersion = "999.0.0";
    a = start();
    await until(() => expect(a.rtl.screen.getByTestId("update-required")).toBeTruthy());
    expect(a.rtl.screen.getByTestId("test-server-band")).toBeTruthy();
    a = await back(a);
    await signedIn(a);
    expect(a.rtl.screen.queryByTestId("test-server-band")).toBeNull();
  });

  it("a test server that stops the app's screens leaves the way back, and the question to production", async () => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    let a = await toTest(start());
    // A phone that dies in the middle of a refresh loses that login, as it always has.
    await settled();
    backends.test.broken = true;
    a = start();
    await until(() => expect(a.rtl.screen.getByTestId("test-server-stopped")).toBeTruthy());
    expect(a.rtl.screen.getByTestId("test-server-band")).toBeTruthy();
    a = await back(a);
    await signedIn(a);

    a = await toTest(a);
    await until(() => expect(a.rtl.screen.getByTestId("test-server-stopped")).toBeTruthy());
    await settled();
    const before = mockPhone.restarts;
    backends.production.testServer = false;
    a = start();
    await until(() => expect(mockPhone.restarts).toBe(before + 1));
    a = start();
    await signedIn(a);
    expect(a.server.SERVER).toBe("production");
    await until(() => expect(testNames()).toEqual([]));
  });
});
