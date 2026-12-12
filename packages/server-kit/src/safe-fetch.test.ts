// SPDX-License-Identifier: AGPL-3.0-only
// SSRF protections of safeFetch (P3.19 part A): a local HTTPS server with a
// certificate made with openssl for the test (none are kept in the
// repository), reached through an injected DNS lookup. No outside network.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo, Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, gzipSync } from "node:zlib";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  isPublicAddress,
  safeFetch,
  SafeFetchError,
  type SafeFetchErrorCode,
  type SafeFetchResponse,
} from "./safe-fetch.ts";

describe("isPublicAddress", () => {
  it.each([
    "93.184.215.14",
    "8.8.8.8",
    "1.1.1.1",
    "172.15.255.255",
    "172.32.0.1",
    "100.63.255.255",
    "100.128.0.1",
    "198.17.255.255",
    "198.20.0.1",
    "2606:4700:4700::1111",
    "2001:4860:4860::8888",
    "2a00:1450:400f:80d::200e",
    "::ffff:8.8.8.8",
    "::ffff:808:808",
    "64:ff9b::808:808",
    "2002:808:808::1",
  ])("%s is public", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    // IPv4
    "0.0.0.0",
    "0.1.2.3",
    "10.0.0.1",
    "10.255.255.255",
    "100.64.0.1",
    "100.127.255.255",
    "127.0.0.1",
    "127.255.255.254",
    "169.254.169.254",
    "169.254.0.1",
    "172.16.0.1",
    "172.31.255.255",
    "192.0.0.8",
    "192.0.2.1",
    "192.88.99.1",
    "192.168.1.1",
    "198.18.0.1",
    "198.19.255.255",
    "198.51.100.7",
    "203.0.113.9",
    "224.0.0.1",
    "239.255.255.250",
    "240.0.0.1",
    "255.255.255.255",
    // IPv6
    "::",
    "::1",
    "0:0:0:0:0:0:0:1",
    "::ffff:127.0.0.1",
    "::ffff:10.0.0.1",
    "::FFFF:A00:1",
    "::ffff:169.254.169.254",
    "::ffff:7f00:1",
    "::127.0.0.1",
    "64:ff9b::10.0.0.1",
    "64:ff9b:1::1",
    "100::1",
    "2001::1",
    "2001:db8::1",
    "3fff::1",
    "2002:a00:1::1",
    "2002:7f00:1::",
    "fc00::1",
    "fd12:3456:789a::1",
    "fe80::1",
    "fe80::1%eth0",
    "febf::1",
    "fec0::1",
    "ff02::1",
    "ff05::1:3",
    // Not addresses
    "",
    "localhost",
    "example.org",
    "1.2.3",
    "256.1.1.1",
    "::g",
  ])("%s is not public", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

// --- A local HTTPS server --------------------------------------------------

let dir: string;
let server: Server;
let port: number;
let ca: string;
const slowSockets = new Set<Socket>();

function openssl(...args: string[]) {
  execFileSync("openssl", args, { cwd: dir, stdio: "ignore" });
}

const ZEROS = Buffer.alloc(10 * 1024 * 1024);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "clubadmin-safe-fetch-"));
  execFileSync(
    "sh",
    ["-c", "printf 'subjectAltName=DNS:feeds.test,DNS:other.test,DNS:internal.test' > san.cnf"],
    { cwd: dir },
  );
  openssl(
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-days",
    "1",
    "-subj",
    "/CN=ca",
    "-keyout",
    "ca.key",
    "-out",
    "ca.crt",
  );
  openssl(
    "req",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-subj",
    "/CN=feeds.test",
    "-keyout",
    "server.key",
    "-out",
    "server.csr",
  );
  openssl(
    "x509",
    "-req",
    "-in",
    "server.csr",
    "-CA",
    "ca.crt",
    "-CAkey",
    "ca.key",
    "-CAcreateserial",
    "-days",
    "1",
    "-out",
    "server.crt",
    "-extfile",
    "san.cnf",
  );
  ca = readFileSync(join(dir, "ca.crt"), "utf8");

  server = createServer(
    { key: readFileSync(join(dir, "server.key")), cert: readFileSync(join(dir, "server.crt")) },
    (req, res) => {
      const url = new URL(req.url ?? "/", "https://x");
      const to = url.searchParams.get("to") ?? "";
      switch (url.pathname) {
        case "/feed":
          res.writeHead(200, {
            "content-type": "application/rss+xml",
            etag: '"v1"',
            "set-cookie": "a=b",
          });
          res.end(
            JSON.stringify({
              host: req.headers.host,
              ua: req.headers["user-agent"],
              method: req.method,
            }),
          );
          return;
        case "/echo": {
          let body = "";
          req.on("data", (chunk: Buffer) => (body += chunk.toString()));
          req.on("end", () => {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({ method: req.method, body, headers: req.headers }));
          });
          return;
        }
        case "/not-modified":
          res.writeHead(req.headers["if-none-match"] === '"v1"' ? 304 : 200);
          res.end();
          return;
        case "/gone":
          res.writeHead(410);
          res.end("gone");
          return;
        case "/redirect":
          res.writeHead(Number(url.searchParams.get("status") ?? 302), { location: to });
          res.end();
          return;
        case "/loop":
          res.writeHead(302, { location: "/loop" });
          res.end();
          return;
        case "/large":
          res.writeHead(200);
          res.end(Buffer.alloc(2 * 1024 * 1024, 65));
          return;
        case "/large-chunked":
          res.writeHead(200, { "transfer-encoding": "chunked" });
          for (let i = 0; i < 32; i += 1) res.write(Buffer.alloc(64 * 1024, 66));
          res.end();
          return;
        case "/gzip":
          res.writeHead(200, { "content-encoding": "gzip" });
          res.end(gzipSync(Buffer.from("hello, compressed")));
          return;
        case "/br":
          res.writeHead(200, { "content-encoding": "br" });
          res.end(brotliCompressSync(Buffer.from("hello, brotli")));
          return;
        case "/gzip-bomb":
          res.writeHead(200, { "content-encoding": "gzip" });
          res.end(gzipSync(ZEROS));
          return;
        case "/slow":
          slowSockets.add(req.socket);
          res.writeHead(200);
          res.write("starting…");
          return; // never ends
        default:
          res.writeHead(404);
          res.end();
      }
    },
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  for (const socket of slowSockets) socket.destroy();
  await new Promise((resolve) => server?.close(resolve));
  if (dir) rmSync(dir, { recursive: true, force: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

/** DNS for the tests: every *.test name is the local server, public.test is public. */
const DNS: Record<string, { address: string; family: 4 | 6 }[]> = {
  "feeds.test": [{ address: "127.0.0.1", family: 4 }],
  "other.test": [{ address: "127.0.0.1", family: 4 }],
  "internal.test": [{ address: "127.0.0.1", family: 4 }],
  "metadata.test": [{ address: "169.254.169.254", family: 4 }],
  "mixed.test": [
    { address: "93.184.215.14", family: 4 },
    { address: "10.0.0.5", family: 4 },
  ],
  "mapped.test": [{ address: "::ffff:127.0.0.1", family: 6 }],
};
const lookup = vi.fn((hostname: string) => {
  const answer = DNS[hostname];
  return answer
    ? Promise.resolve(answer)
    : Promise.reject(Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" }));
});

const opts = () => ({ lookup, ca, privateHosts: ["feeds.test", "other.test"] });
const at = (host: string, path: string) => `https://${host}:${port}${path}`;

const echoed = (res: SafeFetchResponse) =>
  JSON.parse(res.body.toString()) as {
    method: string;
    body: string;
    headers: Record<string, string>;
  };

async function codeOf(promise: Promise<unknown>): Promise<SafeFetchErrorCode | "resolved"> {
  try {
    await promise;
    return "resolved";
  } catch (error) {
    expect(error).toBeInstanceOf(SafeFetchError);
    return (error as SafeFetchError).code;
  }
}

describe("safeFetch", () => {
  it("fetches over HTTPS from an allowed private fixture host, keeping SNI and Host", async () => {
    const res = await safeFetch(at("feeds.test", "/feed"), opts());
    expect(res.status).toBe(200);
    expect(res.url).toBe(at("feeds.test", "/feed"));
    expect(res.headers.etag).toBe('"v1"');
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(JSON.parse(res.body.toString())).toEqual({
      host: `feeds.test:${port}`,
      ua: "ClubAdmin feed fetcher (+https://github.com/SweRavn/ClubAdmin)",
      method: "GET",
    });
  });

  it("sends a method, body and headers, and a custom user agent", async () => {
    const res = await safeFetch(at("feeds.test", "/echo"), {
      ...opts(),
      method: "POST",
      body: '{"a":1}',
      headers: { "Content-Type": "application/json" },
      userAgent: "test agent",
    });
    const echo = JSON.parse(res.body.toString()) as {
      method: string;
      body: string;
      headers: Record<string, string>;
    };
    expect(echo.method).toBe("POST");
    expect(echo.body).toBe('{"a":1}');
    expect(echo.headers["content-type"]).toBe("application/json");
    expect(echo.headers["user-agent"]).toBe("test agent");
    expect(echo.headers["accept-encoding"]).toBe("gzip, deflate, br");
    expect(echo.headers.cookie).toBeUndefined();
  });

  it("returns non-2xx responses (304, 404, 410) instead of throwing", async () => {
    const notModified = await safeFetch(at("feeds.test", "/not-modified"), {
      ...opts(),
      headers: { "If-None-Match": '"v1"' },
    });
    expect(notModified.status).toBe(304);
    expect((await safeFetch(at("feeds.test", "/gone"), opts())).status).toBe(410);
    expect((await safeFetch(at("feeds.test", "/nothing"), opts())).status).toBe(404);
  });

  it("decompresses gzip and brotli", async () => {
    const gz = await safeFetch(at("feeds.test", "/gzip"), opts());
    expect(gz.body.toString()).toBe("hello, compressed");
    expect(gz.headers["content-encoding"]).toBeUndefined();
    expect((await safeFetch(at("feeds.test", "/br"), opts())).body.toString()).toBe(
      "hello, brotli",
    );
  });

  it("connects to the address it checked: DNS is asked once per hop (no rebinding)", async () => {
    let calls = 0;
    const rebinding = () => {
      calls += 1;
      // The second answer would be the cloud metadata service.
      return Promise.resolve([
        { address: calls === 1 ? "127.0.0.1" : "169.254.169.254", family: 4 as const },
      ]);
    };
    const res = await safeFetch(at("feeds.test", "/feed"), { ...opts(), lookup: rebinding });
    expect(res.status).toBe(200);
    expect(calls).toBe(1);
  });

  it("follows relative redirects", async () => {
    const res = await safeFetch(at("feeds.test", "/redirect?to=/feed&status=301"), opts());
    expect(res.status).toBe(200);
    expect(res.url).toBe(at("feeds.test", "/feed"));
  });

  it("turns 303 into GET and keeps the method on 307", async () => {
    const see = await safeFetch(at("feeds.test", "/redirect?to=/echo&status=303"), {
      ...opts(),
      method: "POST",
      body: "x",
    });
    expect(JSON.parse(see.body.toString())).toMatchObject({ method: "GET", body: "" });
    const temp = await safeFetch(at("feeds.test", "/redirect?to=/echo&status=307"), {
      ...opts(),
      method: "POST",
      body: "x",
    });
    expect(JSON.parse(temp.body.toString())).toMatchObject({ method: "POST", body: "x" });
  });

  it("does not send Authorization or Cookie to another host after a redirect", async () => {
    const headers = { Authorization: "Bearer secret", Cookie: "s=1", "X-Other": "kept" };
    const same = await safeFetch(at("feeds.test", "/redirect?to=/echo"), { ...opts(), headers });
    expect(echoed(same).headers).toMatchObject({
      authorization: "Bearer secret",
      cookie: "s=1",
    });
    const other = await safeFetch(
      at("feeds.test", `/redirect?to=${encodeURIComponent(at("other.test", "/echo"))}`),
      { ...opts(), headers },
    );
    const sent = echoed(other).headers;
    expect(sent.authorization).toBeUndefined();
    expect(sent.cookie).toBeUndefined();
    expect(sent["x-other"]).toBe("kept");
  });

  it("refuses private addresses without privateHosts", async () => {
    expect(await codeOf(safeFetch(at("feeds.test", "/feed"), { lookup, ca }))).toBe(
      "private_address",
    );
    expect(await codeOf(safeFetch(at("metadata.test", "/"), { lookup, ca }))).toBe(
      "private_address",
    );
    expect(await codeOf(safeFetch(at("mapped.test", "/"), { lookup, ca }))).toBe("private_address");
  });

  it("refuses IP literals that are not public", async () => {
    for (const host of [
      "127.0.0.1",
      "169.254.169.254",
      "[::1]",
      "[::ffff:10.0.0.1]",
      "[fd00::1]",
      "0.0.0.0",
    ]) {
      expect(await codeOf(safeFetch(`https://${host}:${port}/feed`, { ca }))).toBe(
        "private_address",
      );
    }
  });

  it("refuses a host name when one of its addresses is private", async () => {
    expect(await codeOf(safeFetch("https://mixed.test/feed", { lookup }))).toBe("private_address");
  });

  it("refuses a redirect to a private address", async () => {
    const toInternal = encodeURIComponent(at("internal.test", "/feed"));
    expect(await codeOf(safeFetch(at("feeds.test", `/redirect?to=${toInternal}`), opts()))).toBe(
      "private_address",
    );
    const toMetadata = encodeURIComponent("https://169.254.169.254/latest/meta-data/");
    expect(await codeOf(safeFetch(at("feeds.test", `/redirect?to=${toMetadata}`), opts()))).toBe(
      "private_address",
    );
  });

  it("refuses a redirect to http://", async () => {
    const to = encodeURIComponent(`http://feeds.test:${port}/feed`);
    expect(await codeOf(safeFetch(at("feeds.test", `/redirect?to=${to}`), opts()))).toBe(
      "not_https",
    );
  });

  it("allows only the default port when asked, on every hop (fixture hosts exempt)", async () => {
    const port8443 = "https://example.org:8443/feed";
    expect(await codeOf(safeFetch(port8443, { lookup, defaultPortOnly: true }))).toBe("port");
    const redirect = at("feeds.test", `/redirect?to=${encodeURIComponent(port8443)}`);
    expect(await codeOf(safeFetch(redirect, { ...opts(), defaultPortOnly: true }))).toBe("port");
    const res = await safeFetch(at("feeds.test", "/feed"), { ...opts(), defaultPortOnly: true });
    expect(res.status).toBe(200);
  });

  it("stops after too many redirects", async () => {
    expect(await codeOf(safeFetch(at("feeds.test", "/loop"), opts()))).toBe("too_many_redirects");
    expect(
      await codeOf(
        safeFetch(at("feeds.test", "/redirect?to=/feed"), { ...opts(), maxRedirects: 0 }),
      ),
    ).toBe("too_many_redirects");
  });

  it("refuses bodies larger than maxBytes, declared or streamed", async () => {
    expect(await codeOf(safeFetch(at("feeds.test", "/large"), opts()))).toBe("too_large");
    expect(
      await codeOf(safeFetch(at("feeds.test", "/large-chunked"), { ...opts(), maxBytes: 100_000 })),
    ).toBe("too_large");
    const fits = await safeFetch(at("feeds.test", "/large-chunked"), {
      ...opts(),
      maxBytes: 4 * 1024 * 1024,
    });
    expect(fits.body.length).toBe(32 * 64 * 1024);
  });

  it("refuses a gzip bomb (the limit counts decompressed bytes)", async () => {
    expect(await codeOf(safeFetch(at("feeds.test", "/gzip-bomb"), opts()))).toBe("too_large");
  });

  it("times out on a slow server", async () => {
    const started = Date.now();
    expect(await codeOf(safeFetch(at("feeds.test", "/slow"), { ...opts(), timeoutMs: 300 }))).toBe(
      "timeout",
    );
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it("refuses http://, other schemes, credentials and invalid URLs", async () => {
    expect(await codeOf(safeFetch(`http://feeds.test:${port}/feed`, opts()))).toBe("not_https");
    expect(await codeOf(safeFetch("file:///etc/passwd", opts()))).toBe("not_https");
    expect(await codeOf(safeFetch("gopher://feeds.test/", opts()))).toBe("not_https");
    expect(await codeOf(safeFetch(`https://user:pw@feeds.test:${port}/feed`, opts()))).toBe(
      "credentials_in_url",
    );
    expect(await codeOf(safeFetch("not a url", opts()))).toBe("invalid_url");
  });

  it("maps DNS failures and TLS failures", async () => {
    expect(await codeOf(safeFetch("https://unknown.test/", { lookup }))).toBe("dns");
    // Without the test CA the certificate is not trusted.
    expect(
      await codeOf(safeFetch(at("feeds.test", "/feed"), { lookup, privateHosts: ["feeds.test"] })),
    ).toBe("network");
  });

  it("refuses privateHosts when NODE_ENV=production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(await codeOf(safeFetch(at("feeds.test", "/feed"), opts()))).toBe("private_address");
  });
});
