// SPDX-License-Identifier: AGPL-3.0-only
import type * as NodeCrypto from "node:crypto";

import type { TokenSet } from "../auth/tokens.ts";
import { authorizedFetch, createAppApiClient, type RequestContext } from "./client.ts";

jest.mock("expo-crypto", () => ({
  randomUUID: () => "0199d2a0-0000-4000-8000-000000000001",
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digest: (algorithm: string, data: Uint8Array) => {
    const { createHash } = jest.requireActual<typeof NodeCrypto>("node:crypto");
    const hash = createHash(algorithm.replace("-", "").toLowerCase()).update(data).digest();
    return Promise.resolve(new Uint8Array(hash).buffer);
  },
}));

const set = (name: string): TokenSet => ({
  accessToken: name,
  idToken: `id-${name}`,
  expiresAt: 0,
});

function context(overrides: Partial<RequestContext> = {}): RequestContext {
  return {
    tokens: () => Promise.resolve(set("a1")),
    renew: () => Promise.resolve(set("a2")),
    loginEnded: () => undefined,
    onBehalfOf: () => null,
    acceptLanguage: () => "sv, en;q=0.5",
    client: { platform: "android", version: "1.2.0", device: "Pixel 8 (Android 16)" },
    ...overrides,
  };
}

const ok = () => new Response("{}", { status: 200 });

describe("authorizedFetch", () => {
  it("adds the tokens, language and app headers", async () => {
    const base = jest.fn((_request: Request) => Promise.resolve(ok()));
    await authorizedFetch(
      context(),
      base as unknown as typeof fetch,
    )("https://api.example/api/v1/me");
    const request = base.mock.calls[0]![0];
    expect(request.headers.get("authorization")).toBe("Bearer a1");
    expect(request.headers.get("x-id-token")).toBe("id-a1");
    expect(request.headers.get("accept-language")).toBe("sv, en;q=0.5");
    expect(request.headers.get("x-client-platform")).toBe("android");
    expect(request.headers.get("x-client-version")).toBe("1.2.0");
    expect(request.headers.get("x-client-device")).toBe("Pixel 8 (Android 16)");
  });

  it("sends X-On-Behalf-Of only where it applies", async () => {
    const base = jest.fn((_request: Request) => Promise.resolve(ok()));
    const fetchAs = authorizedFetch(
      context({ onBehalfOf: () => "ward-1" }),
      base as unknown as typeof fetch,
    );
    await fetchAs("https://api.example/api/v1/me/groups");
    await fetchAs("https://api.example/api/v1/me/wards");
    await fetchAs("https://api.example/api/v1/me");
    expect(base.mock.calls.map(([r]) => r.headers.get("x-on-behalf-of"))).toEqual([
      "ward-1",
      null,
      null,
    ]);
  });

  it("solves a challenge and repeats the request once, with its body", async () => {
    const challenge = {
      token: "1.abc.1.3.2.sig",
      bits: 3,
      rounds: 2,
      expiresAt: "2026-12-22T12:00:00.000Z",
    };
    const refused = () => new Response(JSON.stringify({ challenge }), { status: 428 });
    const bodies: string[] = [];
    const base = jest.fn(async (request: Request) => {
      bodies.push(await request.text());
      return bodies.length === 1 ? refused() : ok();
    });
    const response = await authorizedFetch(context(), base as unknown as typeof fetch)(
      "https://api.example/api/v1/invitations/accept",
      { method: "POST", body: '{"code":"ABCD"}' },
    );
    expect(response.status).toBe(200);
    expect(bodies).toEqual(['{"code":"ABCD"}', '{"code":"ABCD"}']);
    expect(base.mock.calls[1]![0].headers.get("x-challenge-solution")).toMatch(
      /^1\.abc\.1\.3\.2\.sig~\d+\.\d+$/,
    );
    // Refused again: the answer is shown, no loop.
    const always = jest.fn(() => Promise.resolve(refused()));
    const second = await authorizedFetch(
      context(),
      always,
    )("https://api.example/api/v1/invitations/lookup?code=ABCD");
    expect(second.status).toBe(428);
    expect(always).toHaveBeenCalledTimes(2);
  });

  it("refreshes once after a 401 and retries the request", async () => {
    const base = jest
      .fn<Promise<Response>, [Request]>()
      .mockResolvedValueOnce(new Response("", { status: 401 }))
      .mockResolvedValueOnce(ok());
    const renew = jest.fn(() => Promise.resolve(set("a2")));
    const res = await authorizedFetch(
      context({ renew }),
      base as unknown as typeof fetch,
    )("https://api.example/api/v1/me/clubs");
    expect(res.status).toBe(200);
    expect(renew).toHaveBeenCalledTimes(1);
    expect(base.mock.calls[1]![0].headers.get("authorization")).toBe("Bearer a2");
  });

  it("ends the login when fresh tokens are refused too (revoked session)", async () => {
    const base = jest.fn(() => Promise.resolve(new Response("", { status: 401 })));
    const loginEnded = jest.fn();
    const res = await authorizedFetch(
      context({ loginEnded }),
      base,
    )("https://api.example/api/v1/me");
    expect(res.status).toBe(401);
    expect(loginEnded).toHaveBeenCalledTimes(1);
  });

  it("does not retry without a login", async () => {
    const base = jest.fn(() => Promise.resolve(new Response("", { status: 401 })));
    const renew = jest.fn(() => Promise.resolve(set("a2")));
    const res = await authorizedFetch(
      context({ tokens: () => Promise.resolve(null), renew }),
      base,
    )("https://api.example/api/v1/meta/client");
    expect(res.status).toBe(401);
    expect(renew).not.toHaveBeenCalled();
    expect(base).toHaveBeenCalledTimes(1);
  });
});

describe("createAppApiClient", () => {
  it("works without Web Crypto, as on Hermes (request IDs from expo-crypto)", async () => {
    const webCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true });
    try {
      const base = jest.fn((_request: Request) =>
        Promise.resolve(
          new Response(JSON.stringify({ clubs: [] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        ),
      );
      const api = createAppApiClient(
        "https://api.example",
        context(),
        base as unknown as typeof fetch,
      );
      const result = await api.GET("/api/v1/me/clubs");
      expect(result.data).toEqual({ clubs: [] });
      expect(base.mock.calls[0]![0].headers.get("x-request-id")).toBe(
        "0199d2a0-0000-4000-8000-000000000001",
      );
    } finally {
      if (webCrypto) Object.defineProperty(globalThis, "crypto", webCrypto);
    }
  });
});
