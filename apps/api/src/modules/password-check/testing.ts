// SPDX-License-Identifier: AGPL-3.0-only
// Test helpers: a stand-in for the range API and Zitadel's signature.

import { createHash, createHmac } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export const sha1 = (text: string) => createHash("sha1").update(text).digest("hex").toUpperCase();

export const zitadelSignature = (
  body: string,
  key: string,
  timestamp = Math.floor(Date.now() / 1000),
) => `t=${timestamp},v1=${createHmac("sha256", key).update(`${timestamp}.${body}`).digest("hex")}`;

export interface RangeStub {
  url: string;
  requests: { path: string; padding: string | undefined }[];
  /** What the stub does with the next requests. */
  mode: "answer" | "hang" | "error";
  close: () => Promise<void>;
}

/** Knows `breached` (count 3) and pads with `padding` (count 0). */
export async function startRangeStub(breached: string[], padding: string[]): Promise<RangeStub> {
  const server = createServer((request, response) => {
    stub.requests.push({
      path: request.url ?? "",
      padding: request.headers["add-padding"] as string | undefined,
    });
    if (stub.mode === "hang") return;
    if (stub.mode === "error") {
      response.writeHead(503).end("down");
      return;
    }
    const prefix = request.url?.split("/").pop() ?? "";
    const lines = [
      `${"0".repeat(35)}:7`,
      ...breached.map(sha1).flatMap((h) => (h.startsWith(prefix) ? [`${h.slice(5)}:3`] : [])),
      ...padding.map(sha1).flatMap((h) => (h.startsWith(prefix) ? [`${h.slice(5)}:0`] : [])),
    ];
    response.end(lines.join("\r\n"));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const stub: RangeStub = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests: [],
    mode: "answer",
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
  return stub;
}
