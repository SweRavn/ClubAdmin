// SPDX-License-Identifier: AGPL-3.0-only
// Hardened outbound HTTPS (P3.19 part A, decision 3; docs/security.md): the
// service's first general outbound fetch, used for federation news feeds
// and other URLs that clubs or operators enter. Protections against SSRF:
//
// - HTTPS only, no user info in the URL;
// - the host name is resolved here and the request refused if ANY of its
//   addresses is not public (loopback, private, link-local and cloud
//   metadata, CGNAT, multicast, reserved, documentation, ...); IP literals
//   are checked the same way;
// - the connection goes to the address that was checked (a custom `lookup`
//   for `https.request`; SNI and Host stay the host name), so a second DNS
//   answer cannot swap it (DNS rebinding);
// - redirects are followed by hand, at most `maxRedirects`, and every hop is
//   checked again; credentials are not sent to another host;
// - one deadline for the whole request including redirects and the body,
//   and a size limit counted while streaming, also after decompression
//   (gzip bombs);
// - no cookies are kept or sent between hops.
//
// Nothing is logged here: callers log the IDs of what they fetch.

import { lookup as dnsLookup } from "node:dns/promises";
import type { IncomingMessage } from "node:http";
import { request, type RequestOptions } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import type { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

import { productName } from "@clubadmin/i18n";

export type SafeFetchErrorCode =
  | "invalid_url"
  | "not_https"
  | "port"
  | "credentials_in_url"
  | "private_address"
  | "dns"
  | "too_many_redirects"
  | "too_large"
  | "timeout"
  | "network"
  | "bad_status";

export class SafeFetchError extends Error {
  readonly code: SafeFetchErrorCode;

  constructor(code: SafeFetchErrorCode, message: string = code, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "SafeFetchError";
    this.code = code;
  }
}

export interface SafeFetchOptions {
  /** Default GET. */
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** E.g. If-None-Match / If-Modified-Since. */
  headers?: Record<string, string>;
  body?: string;
  /** Default 1 MiB, counted while streaming (also when decompressing). */
  maxBytes?: number;
  /** Default 10 000, the whole request including redirects and the body. */
  timeoutMs?: number;
  /** Default 3; each hop is checked again (HTTPS, address). */
  maxRedirects?: number;
  /** Default "Laganda feed fetcher (the product's name, ADR 0071) (+https://github.com/SweRavn/ClubAdmin)". */
  userAgent?: string;
  /**
   * Only the default port (443), on every hop: for URLs clubs enter
   * (P3.19). Hosts in `privateHosts` (development fixtures) are exempt.
   */
  defaultPortOnly?: boolean;
  /** Hostnames allowed to resolve to private addresses: development fixtures only; refused when NODE_ENV=production. */
  privateHosts?: readonly string[];
  /** Tests: a DNS lookup to use instead of node:dns. */
  lookup?: (hostname: string) => Promise<{ address: string; family: 4 | 6 }[]>;
  /** Tests: a CA to trust. */
  ca?: string | Buffer;
}

export interface SafeFetchResponse {
  status: number;
  /** The final URL, after redirects. */
  url: string;
  /**
   * Lower-case names; repeated headers joined with ", ". `set-cookie` is
   * left out, and `content-encoding`/`content-length` are left out when the
   * body was decompressed.
   */
  headers: Record<string, string>;
  body: Buffer;
}

export const SAFE_FETCH_DEFAULTS = {
  maxBytes: 1024 * 1024,
  timeoutMs: 10_000,
  maxRedirects: 3,
} as const;

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
/** Headers never sent to another host after a redirect. */
const CREDENTIAL_HEADERS = new Set(["authorization", "cookie", "proxy-authorization"]);

// --- Addresses -------------------------------------------------------------

/** A dotted IPv4 address as a 32-bit number, or null. */
function parseIPv4(address: string): number | null {
  if (isIP(address) !== 4) return null;
  return address.split(".").reduce((n, part) => n * 256 + Number(part), 0);
}

/** An IPv6 address as eight 16-bit groups, or null. */
function parseIPv6(input: string): number[] | null {
  const address = input.replace(/%.*$/, ""); // zone ID (fe80::1%eth0)
  if (isIP(address) !== 6) return null;
  let text = address.toLowerCase();
  // An embedded dotted IPv4 tail (::ffff:10.0.0.1) becomes two groups.
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (dotted?.[1]) {
    const v4 = parseIPv4(dotted[1]);
    if (v4 === null) return null;
    text =
      text.slice(0, dotted.index) + `${(v4 >>> 16).toString(16)}:${(v4 & 0xffff).toString(16)}`;
  }
  const [head = "", tail] = text.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const missing = 8 - left.length - right.length;
  if (tail === undefined ? missing !== 0 : missing < 1) return null;
  const groups = [...left, ...Array<string>(tail === undefined ? 0 : missing).fill("0"), ...right];
  return groups.map((g) => Number.parseInt(g, 16));
}

/** [network, prefix length] pairs of IPv4 ranges that are not public. */
const NON_PUBLIC_V4: readonly [string, number][] = [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, cloud metadata (169.254.169.254)
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation (TEST-NET-1)
  ["192.88.99.0", 24], // 6to4 relay anycast (deprecated)
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation (TEST-NET-2)
  ["203.0.113.0", 24], // documentation (TEST-NET-3)
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, broadcast 255.255.255.255
];

const NON_PUBLIC_V4_RANGES = NON_PUBLIC_V4.map(([network, bits]) => {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return { network: (parseIPv4(network) ?? 0) & mask, mask };
});

function isPublicV4(n: number): boolean {
  return !NON_PUBLIC_V4_RANGES.some(({ network, mask }) => (n & mask) >>> 0 === network >>> 0);
}

/** Does the IPv6 address start with the given prefix (groups, bit length)? */
function inV6(groups: number[], prefix: number[], bits: number): boolean {
  for (let i = 0; i < 8 && bits > 0; i += 1, bits -= 16) {
    const take = Math.min(bits, 16);
    const mask = (0xffff << (16 - take)) & 0xffff;
    if (((groups[i] ?? 0) & mask) !== ((prefix[i] ?? 0) & mask)) return false;
  }
  return true;
}

function v4From(high: number, low: number): number {
  return ((high << 16) >>> 0) + low;
}

function isPublicV6(g: number[]): boolean {
  // IPv4-mapped (::ffff:a.b.c.d) and NAT64 (64:ff9b::a.b.c.d): the IPv4 address decides.
  if (inV6(g, [0, 0, 0, 0, 0, 0xffff], 96) || inV6(g, [0x64, 0xff9b], 96)) {
    return isPublicV4(v4From(g[6] ?? 0, g[7] ?? 0));
  }
  // 6to4 (2002:a.b.c.d::/48): the embedded IPv4 address decides.
  if (inV6(g, [0x2002], 16)) return isPublicV4(v4From(g[1] ?? 0, g[2] ?? 0));
  // Only global unicast (2000::/3) is public. Everything else is not:
  // ::, ::1, IPv4-compatible ::/96, discard 100::/64, local NAT64
  // 64:ff9b:1::/48, unique-local fc00::/7, link-local fe80::/10,
  // site-local fec0::/10, multicast ff00::/8, ...
  if (!inV6(g, [0x2000], 3)) return false;
  return !(
    inV6(g, [0x2001, 0], 23) || // IETF protocol assignments, incl. Teredo 2001::/32
    inV6(g, [0x2001, 0xdb8], 32) || // documentation
    inV6(g, [0x3fff], 20) // documentation (RFC 9637)
  );
}

/**
 * Whether an IP address is a public unicast address that an outbound fetch
 * may connect to. Anything that is not an IP address is not public.
 */
export function isPublicAddress(address: string): boolean {
  const v4 = parseIPv4(address);
  if (v4 !== null) return isPublicV4(v4);
  const v6 = parseIPv6(address);
  return v6 !== null && isPublicV6(v6);
}

// --- Fetching --------------------------------------------------------------

function normaliseHost(host: string): string {
  return host.toLowerCase().replace(/\.$/, "");
}

interface Target {
  url: URL;
  hostname: string;
  address: string;
  family: 4 | 6;
}

/** Checks a URL and resolves the address to connect to. */
async function resolveTarget(
  raw: string | URL,
  privateHosts: ReadonlySet<string>,
  lookup: NonNullable<SafeFetchOptions["lookup"]>,
  defaultPortOnly: boolean,
): Promise<Target> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch (error) {
    throw new SafeFetchError("invalid_url", "invalid URL", { cause: error });
  }
  if (url.protocol !== "https:") throw new SafeFetchError("not_https", "only https is allowed");
  if (url.username || url.password) {
    throw new SafeFetchError("credentials_in_url", "credentials in the URL are not allowed");
  }
  const hostname = url.hostname.replace(/^\[(.*)\]$/, "$1");
  if (!hostname) throw new SafeFetchError("invalid_url", "no host");
  const allowPrivate = privateHosts.has(normaliseHost(hostname));
  if (defaultPortOnly && !allowPrivate && url.port !== "" && url.port !== "443") {
    throw new SafeFetchError("port", "only the default port is allowed");
  }

  const literal = isIP(hostname);
  if (literal) {
    if (!allowPrivate && !isPublicAddress(hostname)) {
      throw new SafeFetchError("private_address", "the address is not public");
    }
    return { url, hostname, address: hostname, family: literal as 4 | 6 };
  }

  let addresses: { address: string; family: 4 | 6 }[];
  try {
    addresses = await lookup(hostname);
  } catch (error) {
    throw new SafeFetchError("dns", "the host name could not be resolved", { cause: error });
  }
  const first = addresses[0];
  if (!first) throw new SafeFetchError("dns", "the host name has no addresses");
  if (!addresses.every((a) => isIP(a.address) === a.family)) {
    throw new SafeFetchError("dns", "the host name resolved to an invalid address");
  }
  if (!allowPrivate && !addresses.every((a) => isPublicAddress(a.address))) {
    throw new SafeFetchError(
      "private_address",
      "the host name resolves to an address that is not public",
    );
  }
  return { url, hostname, address: first.address, family: first.family };
}

async function systemLookup(hostname: string): Promise<{ address: string; family: 4 | 6 }[]> {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results.map((r) => ({ address: r.address, family: r.family === 6 ? 6 : 4 }));
}

/** A `lookup` for `https.request` that always answers with the checked address. */
function pinnedLookup(address: string, family: 4 | 6): LookupFunction {
  return (_hostname, options, callback) => {
    if (options.all) {
      (callback as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [
        { address, family },
      ]);
    } else {
      callback(null, address, family);
    }
  };
}

function send(
  target: Target,
  init: { method: string; headers: Record<string, string>; body?: string | undefined },
  ca: string | Buffer | undefined,
  signal: AbortSignal,
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const options: RequestOptions = {
      host: target.hostname,
      port: target.url.port ? Number(target.url.port) : 443,
      path: `${target.url.pathname}${target.url.search}`,
      method: init.method,
      headers: init.headers,
      agent: false,
      signal,
    };
    // A literal address needs no lookup; a name connects to the checked address.
    if (!isIP(target.hostname)) options.lookup = pinnedLookup(target.address, target.family);
    if (ca !== undefined) options.ca = ca;
    const req = request(options, resolve);
    req.on("error", reject);
    req.end(init.body);
  });
}

function headersOf(res: IncomingMessage): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(res.headers)) {
    if (name === "set-cookie" || value === undefined) continue;
    headers[name] = Array.isArray(value) ? value.join(", ") : value;
  }
  return headers;
}

function decoderFor(encoding: string | undefined): Readable | null {
  switch ((encoding ?? "").trim().toLowerCase()) {
    case "":
    case "identity":
      return null;
    case "gzip":
    case "x-gzip":
      return createGunzip();
    case "deflate":
      return createInflate();
    case "br":
      return createBrotliDecompress();
    default:
      throw new SafeFetchError("network", "unsupported content encoding");
  }
}

/** Reads the body, decompressing it, and fails once either side passes maxBytes. */
async function readBody(
  res: IncomingMessage,
  maxBytes: number,
): Promise<{ body: Buffer; decoded: boolean }> {
  const declared = Number(res.headers["content-length"]);
  if (Number.isFinite(declared) && declared > maxBytes) {
    res.destroy();
    throw new SafeFetchError("too_large", "the response is too large");
  }
  let decoder: Readable | null;
  try {
    decoder = decoderFor(res.headers["content-encoding"]);
  } catch (error) {
    res.destroy();
    throw error;
  }

  // The compressed side is counted too: a decoder must not read without limit.
  let source: Readable = res;
  if (decoder) {
    let received = 0;
    res.on("data", (chunk: Buffer) => {
      received += chunk.length;
      if (received > maxBytes)
        decoder.destroy(new SafeFetchError("too_large", "the response is too large"));
    });
    res.on("error", (error) => decoder.destroy(error));
    source = res.pipe(decoder as NodeJS.WritableStream & Readable);
  }

  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of source as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > maxBytes) throw new SafeFetchError("too_large", "the response is too large");
      chunks.push(chunk);
    }
  } catch (error) {
    res.destroy();
    decoder?.destroy();
    throw error;
  }
  return { body: Buffer.concat(chunks), decoded: decoder !== null };
}

function toSafeFetchError(error: unknown, signal: AbortSignal): SafeFetchError {
  if (error instanceof SafeFetchError) return error;
  if (signal.aborted)
    return new SafeFetchError("timeout", "the request took too long", { cause: error });
  return new SafeFetchError("network", "the request failed", { cause: error });
}

/**
 * Fetches an HTTPS URL on a public address (see the top of this file).
 * Non-2xx responses (304, 404, 410, ...) are returned, not thrown; failures
 * throw a SafeFetchError with a code.
 */
export async function safeFetch(
  url: string,
  options: SafeFetchOptions = {},
): Promise<SafeFetchResponse> {
  const maxBytes = options.maxBytes ?? SAFE_FETCH_DEFAULTS.maxBytes;
  const timeoutMs = options.timeoutMs ?? SAFE_FETCH_DEFAULTS.timeoutMs;
  const maxRedirects = options.maxRedirects ?? SAFE_FETCH_DEFAULTS.maxRedirects;
  const privateHosts = new Set((options.privateHosts ?? []).map(normaliseHost));
  if (privateHosts.size > 0 && process.env.NODE_ENV === "production") {
    throw new SafeFetchError("private_address", "privateHosts is not allowed in production");
  }
  const lookup = options.lookup ?? systemLookup;

  let method: string = options.method ?? "GET";
  let body = options.body;
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    const key = name.toLowerCase();
    if (key === "host" || key === "content-length" || key === "connection") continue;
    headers[key] = value;
  }
  headers["user-agent"] =
    options.userAgent ?? `${productName()} feed fetcher (+https://github.com/SweRavn/ClubAdmin)`;
  headers["accept-encoding"] = "gzip, deflate, br";

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const { signal } = controller;
  const deadline = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () =>
      reject(new SafeFetchError("timeout", "the request took too long")),
    );
  });
  deadline.catch(() => undefined);

  const run = async (): Promise<SafeFetchResponse> => {
    let current: string | URL = url;
    let previousHost: string | null = null;
    for (let hop = 0; ; hop += 1) {
      const target = await resolveTarget(
        current,
        privateHosts,
        lookup,
        options.defaultPortOnly ?? false,
      );
      if (signal.aborted) throw new SafeFetchError("timeout", "the request took too long");
      if (previousHost !== null && normaliseHost(target.hostname) !== previousHost) {
        for (const name of CREDENTIAL_HEADERS) delete headers[name];
      }
      previousHost = normaliseHost(target.hostname);

      const requestHeaders = { ...headers };
      if (body !== undefined) requestHeaders["content-length"] = String(Buffer.byteLength(body));
      const res = await send(target, { method, headers: requestHeaders, body }, options.ca, signal);

      const location = res.headers.location;
      if (REDIRECTS.has(res.statusCode ?? 0) && location) {
        res.resume();
        res.destroy();
        if (hop >= maxRedirects)
          throw new SafeFetchError("too_many_redirects", "too many redirects");
        try {
          current = new URL(location, target.url);
        } catch (error) {
          throw new SafeFetchError("invalid_url", "invalid redirect location", { cause: error });
        }
        const status = res.statusCode ?? 0;
        if (status === 303 || ((status === 301 || status === 302) && method === "POST")) {
          method = "GET";
          body = undefined;
          delete headers["content-type"];
        }
        continue;
      }

      const { body: content, decoded } = await readBody(res, maxBytes);
      const responseHeaders = headersOf(res);
      if (decoded) {
        delete responseHeaders["content-encoding"];
        delete responseHeaders["content-length"];
      }
      return {
        status: res.statusCode ?? 0,
        url: target.url.toString(),
        headers: responseHeaders,
        body: content,
      };
    }
  };

  try {
    return await Promise.race([run(), deadline]);
  } catch (error) {
    throw toSafeFetchError(error, signal);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
