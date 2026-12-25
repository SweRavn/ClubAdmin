// SPDX-License-Identifier: AGPL-3.0-only
// Object storage over the S3 API (ADR 0011): AWS Signature Version 4 and the
// handful of calls the application needs (multipart upload, delete,
// pre-signed downloads), on fetch, without an SDK. Path-style URLs, which
// Garage, SeaweedFS and the hosted providers all accept.

import { createHash, createHmac } from "node:crypto";
import type { ReadableStream } from "node:stream/web";

import { z } from "@laganda/shared";

const sha256Hex = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string) =>
  createHmac("sha256", key).update(data).digest();

const encodeRfc3986 = (value: string) =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

const amzDateOf = (now: Date) =>
  now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");

const canonicalUri = (url: URL) =>
  url.pathname
    .split("/")
    .map((segment) => encodeRfc3986(decodeURIComponent(segment)))
    .join("/") || "/";

const canonicalQuery = (params: Iterable<[string, string]>) =>
  [...params]
    .map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(v)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");

function signingKey(secretAccessKey: string, dateStamp: string, region: string, service: string) {
  return hmac(
    hmac(hmac(hmac(`AWS4${secretAccessKey}`, dateStamp), region), service),
    "aws4_request",
  );
}

export interface SignInput {
  method: string;
  url: URL;
  region: string;
  service?: string;
  accessKeyId: string;
  secretAccessKey: string;
  body?: string | Buffer;
  /** Extra headers to send and sign (lower-case names). */
  headers?: Record<string, string>;
  now?: Date;
}

/** Returns all headers (including Authorization) for the request. */
export function signV4(input: SignInput): Record<string, string> {
  const service = input.service ?? "s3";
  const amzDate = amzDateOf(input.now ?? new Date());
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(input.body ?? "");

  const headers: Record<string, string> = {
    host: input.url.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    ...Object.fromEntries(
      Object.entries(input.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
    ),
  };
  const signedHeaderNames = Object.keys(headers).sort();
  const canonicalHeaders = signedHeaderNames.map((h) => `${h}:${headers[h]?.trim()}\n`).join("");
  const signedHeaders = signedHeaderNames.join(";");

  const canonicalRequest = [
    input.method.toUpperCase(),
    canonicalUri(input.url),
    canonicalQuery(input.url.searchParams.entries()),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");
  const scope = `${dateStamp}/${input.region}/${service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const signature = createHmac(
    "sha256",
    signingKey(input.secretAccessKey, dateStamp, input.region, service),
  )
    .update(stringToSign)
    .digest("hex");

  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

/** A pre-signed GET URL (query-string authentication, unsigned payload). */
export function presignGetUrl(input: {
  url: URL;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  expiresSeconds: number;
  /** Extra query parameters to sign, e.g. response-content-disposition. */
  query?: Record<string, string>;
  now?: Date;
  /** GET (default) or PUT (uploads). */
  method?: "GET" | "PUT";
  /** Extra headers the client must send unchanged (lower-case names), e.g. content-length. */
  headers?: Record<string, string>;
}): string {
  const amzDate = amzDateOf(input.now ?? new Date());
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/${input.region}/s3/aws4_request`;
  const url = new URL(input.url);
  const headers: Record<string, string> = { ...input.headers, host: url.host };
  const headerNames = Object.keys(headers).sort();
  const params: Record<string, string> = {
    ...input.query,
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${input.accessKeyId}/${scope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(input.expiresSeconds),
    "X-Amz-SignedHeaders": headerNames.join(";"),
  };
  const query = canonicalQuery(Object.entries(params));
  const canonicalRequest = [
    input.method ?? "GET",
    canonicalUri(url),
    query,
    headerNames.map((h) => `${h}:${headers[h]?.trim()}\n`).join(""),
    headerNames.join(";"),
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const signature = createHmac(
    "sha256",
    signingKey(input.secretAccessKey, dateStamp, input.region, "s3"),
  )
    .update(stringToSign)
    .digest("hex");
  return `${url.origin}${canonicalUri(url)}?${query}&X-Amz-Signature=${signature}`;
}

/**
 * Lifecycle rules of the files bucket (docs/gdpr.md): member exports (P1.2)
 * and uploaded import files (P1.3b) are deleted after two days, "download
 * my data" files (P1.8b, kept seven days) after eight, even if the jobs that
 * delete them do not run. Invoice PDFs (P1.13) are accounting records: kept
 * eight years (decision 15), deleted earlier by billing:retention.
 */
export const FILE_EXPIRY_RULES = [
  { id: "member-exports", prefix: "exports/", days: 2 },
  { id: "member-imports", prefix: "imports/", days: 2 },
  { id: "data-exports", prefix: "data-exports/", days: 8 },
  { id: "billing-invoices", prefix: "billing/", days: 2922 },
  // P3.3: uploaded profile pictures the worker never processed.
  { id: "picture-uploads", prefix: "uploads/pictures/", days: 2 },
  // P3.13: and drawings for exercises.
  { id: "training-picture-uploads", prefix: "uploads/training-pictures/", days: 2 },
  // And the hosting organisation's logo.
  { id: "hosting-uploads", prefix: "uploads/hosting/", days: 2 },
  // P3.11: and pictures for posts on the public pages.
  { id: "public-uploads", prefix: "public-uploads/", days: 2 },
] as const;

/** S3_* settings (api and worker); without S3_ENDPOINT there is no object storage. */
export const objectStorageConfigShape = {
  S3_ENDPOINT: z.url().optional(),
  /** The endpoint browsers reach for pre-signed downloads; defaults to S3_ENDPOINT. */
  S3_PUBLIC_ENDPOINT: z.url().optional(),
  /**
   * The provider's region (part of every request signature). No default: a
   * guessed region only works for some providers (ADR 0011); required with
   * S3_ENDPOINT (objectStorageConfigIssues).
   */
  S3_REGION: z.string().min(1).optional(),
  S3_BUCKET_FILES: z.string().default("laganda-files"),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
} as const;

export interface ObjectStorageConfig {
  endpoint: string;
  publicEndpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** Settings that only make sense together (for the API's and worker's config checks). */
export function objectStorageConfigIssues(env: {
  S3_ENDPOINT?: string | undefined;
  S3_REGION?: string | undefined;
}): { variable: string; message: string }[] {
  return env.S3_ENDPOINT && !env.S3_REGION
    ? [
        {
          variable: "S3_REGION",
          message: "required when S3_ENDPOINT is set (the provider's region)",
        },
      ]
    : [];
}

export function objectStorageConfig(env: {
  S3_ENDPOINT?: string | undefined;
  S3_PUBLIC_ENDPOINT?: string | undefined;
  S3_REGION?: string | undefined;
  S3_BUCKET_FILES: string;
  S3_ACCESS_KEY_ID?: string | undefined;
  S3_SECRET_ACCESS_KEY?: string | undefined;
}): ObjectStorageConfig | null {
  if (!env.S3_ENDPOINT || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) return null;
  if (!env.S3_REGION) throw new Error("S3_REGION is required when S3_ENDPOINT is set");
  return {
    endpoint: env.S3_ENDPOINT,
    publicEndpoint: env.S3_PUBLIC_ENDPOINT ?? env.S3_ENDPOINT,
    region: env.S3_REGION,
    bucket: env.S3_BUCKET_FILES,
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
  };
}

export class ObjectStorageError extends Error {
  readonly status: number;

  constructor(operation: string, status: number) {
    // The response body may echo the key; keep it out of the message.
    super(`object storage ${operation} failed with HTTP ${status}`);
    this.name = "ObjectStorageError";
    this.status = status;
  }
}

const tag = (xml: string, name: string) =>
  new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`).exec(xml)?.[1] ?? null;

const unescapeXml = (text: string) =>
  text
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/** An object being read. */
export interface StoredObject {
  body: ReadableStream;
  size: number | null;
  contentType: string;
}

/** One bucket of S3-compatible object storage. */
export class ObjectStorage {
  readonly config: ObjectStorageConfig;

  constructor(config: ObjectStorageConfig) {
    this.config = config;
  }

  private objectUrl(key: string, base = this.config.endpoint): URL {
    const url = new URL(base);
    const prefix = url.pathname.replace(/\/$/, "");
    url.pathname = `${prefix}/${this.config.bucket}/${key.split("/").map(encodeRfc3986).join("/")}`;
    return url;
  }

  private async send(
    operation: string,
    method: string,
    url: URL,
    options: { body?: Buffer; headers?: Record<string, string> } = {},
  ): Promise<Response> {
    const headers = signedHeaders(this.config, method, url, options.body, options.headers);
    const init: RequestInit = { method, headers };
    if (options.body) init.body = new Uint8Array(options.body);
    const response = await fetch(url, init);
    if (!response.ok) {
      await response.body?.cancel();
      throw new ObjectStorageError(operation, response.status);
    }
    return response;
  }

  async putObject(key: string, body: Buffer, contentType: string): Promise<void> {
    const response = await this.send("put", "PUT", this.objectUrl(key), {
      body,
      headers: {
        "content-type": contentType,
        // Buckets with object lock require a checksum (the audit stream).
        "content-md5": createHash("md5").update(body).digest("base64"),
      },
    });
    await response.body?.cancel();
  }

  /** Keys under a prefix in key order, after `startAfter`; a page of up to 1,000 at a time. */
  async *listKeys(prefix: string, startAfter?: string): AsyncGenerator<string> {
    let token: string | null = null;
    do {
      const url = new URL(this.config.endpoint);
      url.pathname = `${url.pathname.replace(/\/$/, "")}/${this.config.bucket}`;
      url.searchParams.set("list-type", "2");
      url.searchParams.set("prefix", prefix);
      if (startAfter) url.searchParams.set("start-after", startAfter);
      if (token) url.searchParams.set("continuation-token", token);
      const response = await this.send("list", "GET", url);
      const text = await response.text();
      for (const match of text.matchAll(/<Key>([^<]*)<\/Key>/g)) yield unescapeXml(match[1]!);
      const next = tag(text, "NextContinuationToken");
      token = tag(text, "IsTruncated") === "true" && next ? unescapeXml(next) : null;
    } while (token);
  }

  async createMultipartUpload(key: string, contentType: string): Promise<string> {
    const url = this.objectUrl(key);
    url.searchParams.set("uploads", "");
    const response = await this.send("create multipart upload", "POST", url, {
      headers: { "content-type": contentType },
    });
    const uploadId = tag(await response.text(), "UploadId");
    if (!uploadId) throw new ObjectStorageError("create multipart upload", 502);
    return uploadId;
  }

  /** Uploads one part (all but the last at least 5 MiB) and returns its ETag. */
  async uploadPart(key: string, uploadId: string, partNumber: number, body: Buffer) {
    const url = this.objectUrl(key);
    url.searchParams.set("partNumber", String(partNumber));
    url.searchParams.set("uploadId", uploadId);
    const response = await this.send("upload part", "PUT", url, { body });
    await response.body?.cancel();
    const etag = response.headers.get("etag");
    if (!etag) throw new ObjectStorageError("upload part", 502);
    return etag;
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: readonly { partNumber: number; etag: string }[],
  ): Promise<void> {
    const url = this.objectUrl(key);
    url.searchParams.set("uploadId", uploadId);
    const body = Buffer.from(
      `<CompleteMultipartUpload>${parts
        .map((p) => `<Part><PartNumber>${p.partNumber}</PartNumber><ETag>${p.etag}</ETag></Part>`)
        .join("")}</CompleteMultipartUpload>`,
    );
    const response = await this.send("complete multipart upload", "POST", url, {
      body,
      headers: { "content-type": "application/xml" },
    });
    // S3 can answer 200 with an error document.
    const text = await response.text();
    if (text.includes("<Error>")) throw new ObjectStorageError("complete multipart upload", 500);
  }

  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    const url = this.objectUrl(key);
    url.searchParams.set("uploadId", uploadId);
    const response = await this.send("abort multipart upload", "DELETE", url);
    await response.body?.cancel();
  }

  /**
   * The object's bytes, or null if it does not exist. Fails (413) when it is
   * larger than `maxBytes`, without reading more.
   */
  async getObject(key: string, options: { maxBytes: number }): Promise<Buffer | null> {
    const url = this.objectUrl(key);
    const headers = signedHeaders(this.config, "GET", url, undefined, undefined);
    const response = await fetch(url, { headers });
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new ObjectStorageError("get", response.status);
    }
    const length = Number(response.headers.get("content-length") ?? "0");
    if (length > options.maxBytes) {
      await response.body?.cancel();
      throw new ObjectStorageError("get", 413);
    }
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of response.body ?? []) {
      total += (chunk as Uint8Array).byteLength;
      if (total > options.maxBytes) throw new ObjectStorageError("get", 413);
      chunks.push(Buffer.from(chunk as Uint8Array));
    }
    return Buffer.concat(chunks);
  }

  /** The object as a stream, or null if it does not exist (the app updates' files, P3.17). */
  async openObject(key: string): Promise<StoredObject | null> {
    const url = this.objectUrl(key);
    const headers = signedHeaders(this.config, "GET", url, undefined, undefined);
    const response = await fetch(url, { headers });
    if (response.ok && response.body) {
      const length = response.headers.get("content-length");
      return {
        body: response.body as ReadableStream,
        size: length === null ? null : Number(length),
        contentType: response.headers.get("content-type") ?? "application/octet-stream",
      };
    }
    await response.body?.cancel();
    if (response.status === 404) return null;
    throw new ObjectStorageError("get", response.status);
  }

  /** Deletes the object; deleting a missing object succeeds. */
  async deleteObject(key: string): Promise<void> {
    const response = await this.send("delete", "DELETE", this.objectUrl(key));
    await response.body?.cancel();
  }

  /**
   * Makes sure the bucket deletes objects under `prefix` after `days` days
   * (and abandoned multipart uploads after one day). A bucket with other
   * lifecycle rules is left alone ("conflict"): PUT replaces the whole
   * configuration.
   */
  async ensureExpiryRule(rule: {
    id: string;
    prefix: string;
    days: number;
  }): Promise<"present" | "added" | "conflict"> {
    return this.ensureExpiryRules([rule]);
  }

  /**
   * ensureExpiryRule for several prefixes (member exports and imports): the
   * configuration is written with all of them when the bucket has none of
   * its own rules besides these IDs.
   */
  async ensureExpiryRules(
    rules: readonly { id: string; prefix: string; days: number }[],
  ): Promise<"present" | "added" | "conflict"> {
    const url = new URL(this.config.endpoint);
    url.pathname = `${url.pathname.replace(/\/$/, "")}/${this.config.bucket}`;
    url.searchParams.set("lifecycle", "");
    const headers = signedHeaders(this.config, "GET", url, undefined, undefined);
    const current = await fetch(url, { headers });
    const text = await current.text();
    if (current.ok) {
      const ids = [...text.matchAll(/<ID>([^<]*)<\/ID>/g)].map((m) => m[1]);
      if (ids.some((id) => !rules.some((r) => r.id === id))) return "conflict";
      if (rules.every((r) => ids.includes(r.id))) return "present";
    } else if (current.status !== 404) {
      throw new ObjectStorageError("get lifecycle", current.status);
    }
    const body = Buffer.from(
      `<LifecycleConfiguration>${rules
        .map(
          (rule) =>
            `<Rule><ID>${rule.id}</ID><Status>Enabled</Status>` +
            `<Filter><Prefix>${rule.prefix}</Prefix></Filter><Expiration><Days>${rule.days}</Days></Expiration>` +
            `<AbortIncompleteMultipartUpload><DaysAfterInitiation>1</DaysAfterInitiation></AbortIncompleteMultipartUpload>` +
            `</Rule>`,
        )
        .join("")}</LifecycleConfiguration>`,
    );
    const response = await this.send("put lifecycle", "PUT", url, {
      body,
      headers: {
        "content-type": "application/xml",
        "content-md5": createHash("md5").update(body).digest("base64"),
      },
    });
    await response.body?.cancel();
    return "added";
  }

  /**
   * A short-lived upload link on the public endpoint (ADR 0011, P1.3b): PUT
   * with exactly `size` bytes (content-length is signed, so a larger file is
   * refused by the storage) and the signed content type.
   */
  presignUpload(
    key: string,
    options: { expiresSeconds: number; size: number; contentType: string },
  ): string {
    return presignGetUrl({
      url: this.objectUrl(key, this.config.publicEndpoint),
      region: this.config.region,
      accessKeyId: this.config.accessKeyId,
      secretAccessKey: this.config.secretAccessKey,
      expiresSeconds: options.expiresSeconds,
      method: "PUT",
      headers: { "content-length": String(options.size), "content-type": options.contentType },
    });
  }

  /**
   * A link that shows the object in the browser (a profile picture, P3.3),
   * on the public endpoint. Signed at `signedAt`: links signed at the same
   * moment are the same string, so a client may cache them.
   */
  presignView(key: string, options: { expiresSeconds: number; signedAt: Date }): string {
    return presignGetUrl({
      url: this.objectUrl(key, this.config.publicEndpoint),
      region: this.config.region,
      accessKeyId: this.config.accessKeyId,
      secretAccessKey: this.config.secretAccessKey,
      expiresSeconds: options.expiresSeconds,
      now: options.signedAt,
    });
  }

  /**
   * A short-lived download link on the public endpoint, saved as an
   * attachment under `filename` (an ASCII fallback, and the UTF-8 name per
   * RFC 6266/5987 when it has other characters, e.g. "Matchschema vår.pdf").
   */
  presignDownload(key: string, options: { expiresSeconds: number; filename: string }): string {
    return presignGetUrl({
      url: this.objectUrl(key, this.config.publicEndpoint),
      region: this.config.region,
      accessKeyId: this.config.accessKeyId,
      secretAccessKey: this.config.secretAccessKey,
      expiresSeconds: options.expiresSeconds,
      query: { "response-content-disposition": contentDisposition(options.filename) },
    });
  }
}

/** `attachment` with the file name: quotes, backslashes and control characters removed. */
export function contentDisposition(filename: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are what is removed
  const clean = filename.replace(/["\\\u0000-\u001f\u007f]/g, "");
  const ascii = clean.replace(/[^\x20-\x7e]/g, "_");
  return ascii === clean
    ? `attachment; filename="${ascii}"`
    : `attachment; filename="${ascii}"; filename*=UTF-8''${encodeRfc3986(clean)}`;
}

function signedHeaders(
  config: ObjectStorageConfig,
  method: string,
  url: URL,
  body: Buffer | undefined,
  headers: Record<string, string> | undefined,
): Record<string, string> {
  const signed = signV4({
    method,
    url,
    region: config.region,
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    ...(body ? { body } : {}),
    ...(headers ? { headers } : {}),
  });
  // fetch sets Host itself.
  const { host: _host, ...rest } = signed;
  return rest;
}
