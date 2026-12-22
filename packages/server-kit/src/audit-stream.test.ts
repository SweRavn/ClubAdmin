// SPDX-License-Identifier: AGPL-3.0-only
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  auditStreamConfig,
  auditStreamConfigIssues,
  auditStreamKey,
  auditStreamStartAfter,
  packAuditStream,
  unpackAuditStream,
} from "./audit-stream.ts";
import { ObjectStorage } from "./object-storage.ts";

const settings = {
  AUDIT_STREAM_S3_ENDPOINT: "https://s3.example.org",
  AUDIT_STREAM_S3_REGION: "eu",
  AUDIT_STREAM_S3_BUCKET: "audit",
  AUDIT_STREAM_S3_ACCESS_KEY_ID: "id",
  AUDIT_STREAM_S3_SECRET_ACCESS_KEY: "secret",
};

describe("audit stream", () => {
  it("is configured completely or not at all", () => {
    expect(auditStreamConfig({})).toBeNull();
    expect(auditStreamConfig(settings)).toMatchObject({ bucket: "audit", region: "eu" });
    const { AUDIT_STREAM_S3_BUCKET: _, ...incomplete } = settings;
    expect(auditStreamConfigIssues(incomplete).map((i) => i.variable)).toEqual([
      "AUDIT_STREAM_S3_BUCKET",
    ]);
    expect(() => auditStreamConfig(incomplete)).toThrow("AUDIT_STREAM_S3_BUCKET");
  });

  it("names objects so that a day's listing starts at its first", () => {
    const at = new Date("2026-12-22T23:59:00Z");
    const key = auditStreamKey(at, { tx: "812", id: "0190" });
    expect(key).toBe("audit-stream/2026-12-22/00000000000000000812-0190.ndjson.gz");
    expect(key > auditStreamStartAfter(at)).toBe(true);
    expect(key > auditStreamStartAfter(new Date("2026-12-23T00:00:00Z"))).toBe(false);
  });

  it("packs and unpacks events", async () => {
    const events = [{ id: "a", clubId: null }, { id: "b" }];
    expect(await unpackAuditStream(await packAuditStream(events))).toEqual(events);
  });
});

describe("listing a bucket", () => {
  let server: Server;
  const asked: string[] = [];
  beforeAll(async () => {
    server = createServer((request, response) => {
      const url = new URL(request.url!, "http://x");
      asked.push(url.search);
      const second = url.searchParams.get("continuation-token") === "a/b=&";
      response.end(
        second
          ? "<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>p/3</Key></Contents></ListBucketResult>"
          : "<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>a/b=&amp;</NextContinuationToken><Contents><Key>p/1</Key></Contents><Contents><Key>p/a&amp;b</Key></Contents></ListBucketResult>",
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  });
  afterAll(() => server.close());

  it("follows the pages and unescapes keys", async () => {
    const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const storage = new ObjectStorage({
      ...{ endpoint, publicEndpoint: endpoint, region: "eu", bucket: "b" },
      ...{ accessKeyId: "id", secretAccessKey: "secret" },
    });
    const keys: string[] = [];
    for await (const key of storage.listKeys("p/", "p/0")) keys.push(key);
    expect(keys).toEqual(["p/1", "p/a&b", "p/3"]);
    expect(asked[0]).toContain("start-after=p%2F0");
  });
});
