// SPDX-License-Identifier: AGPL-3.0-only
// Mutual TLS for payment plugins (plugin API 1.1.0, P3.6): the host sends
// the club's client certificate and key, trusts the given CA, and a server
// that requires a client certificate accepts the call and refuses one
// without it. The certificates are made with openssl for the test (none
// are kept in the repository).

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TLSSocket } from "node:tls";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { RequestNotSentError, tlsSend } from "./plugins.service.ts";

let dir: string;
let server: Server;
let url: string;
let waited: Promise<void>;
const pem = (name: string) => readFileSync(join(dir, name), "utf8");

function openssl(...args: string[]) {
  execFileSync("openssl", args, { cwd: dir, stdio: "ignore" });
}

/** A CA, a server certificate for localhost, the club's client certificate; a stranger's from another CA. */
function makeCertificates() {
  for (const ca of ["ca", "other"]) {
    openssl(
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      `/CN=${ca}`,
      "-keyout",
      `${ca}.key`,
      "-out",
      `${ca}.crt`,
    );
  }
  const issue = (name: string, cn: string, ca: string, extra: string[] = []) => {
    openssl(
      "req",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-subj",
      `/CN=${cn}`,
      "-keyout",
      `${name}.key`,
      "-out",
      `${name}.csr`,
    );
    openssl(
      "x509",
      "-req",
      "-in",
      `${name}.csr`,
      "-CA",
      `${ca}.crt`,
      "-CAkey",
      `${ca}.key`,
      "-CAcreateserial",
      "-days",
      "1",
      "-out",
      `${name}.crt`,
      ...extra,
    );
  };
  issue("server", "localhost", "ca", ["-extfile", "san.cnf"]);
  issue("client", "1231181189", "ca");
  issue("stranger", "1239999999", "other");
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "laganda-mtls-"));
  execFileSync("sh", ["-c", "printf 'subjectAltName=DNS:localhost' > san.cnf"], { cwd: dir });
  makeCertificates();
  let arrived = () => {};
  waited = new Promise((resolve) => (arrived = resolve));
  server = createServer(
    {
      key: pem("server.key"),
      cert: pem("server.crt"),
      ca: pem("ca.crt"),
      requestCert: true,
      rejectUnauthorized: true,
    },
    (req, res) => {
      const peer = (req.socket as TLSSocket).getPeerCertificate();
      let body = "";
      req.on("data", (chunk: Buffer) => (body += chunk.toString()));
      req.on("end", () => {
        if (req.url!.endsWith("?hang-up")) return req.socket.destroy();
        if (req.url!.endsWith("?wait")) return arrived();
        res.writeHead(201, { "content-type": "application/json", paymentrequesttoken: "abc" });
        res.end(JSON.stringify({ method: req.method, client: peer.subject.CN, body }));
      });
    },
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `https://localhost:${(server.address() as AddressInfo).port}/swish-cpcapi/api/v2/paymentrequests/X`;
});

afterAll(async () => {
  await new Promise((resolve) => server?.close(resolve));
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("tlsSend (mTLS)", () => {
  it("presents the club's certificate and trusts the given CA", async () => {
    const res = await tlsSend(url, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: '{"a":1}',
      tls: { cert: pem("client.crt"), key: pem("client.key"), ca: pem("ca.crt") },
    });
    expect(res.status).toBe(201);
    expect(res.headers.paymentrequesttoken).toBe("abc");
    expect(JSON.parse(res.body)).toEqual({
      method: "PATCH",
      client: "1231181189",
      body: '{"a":1}',
    });
  });

  it("is refused with a certificate the server does not trust, and refuses a server it does not trust", async () => {
    await expect(
      tlsSend(url, {
        tls: { cert: pem("stranger.crt"), key: pem("stranger.key"), ca: pem("ca.crt") },
      }),
    ).rejects.toThrow();
    await expect(
      tlsSend(url, { tls: { cert: pem("client.crt"), key: pem("client.key") } }),
    ).rejects.toThrow();
  });

  it("says that a request was not sent only when no connection was made (FIN-001)", async () => {
    const tls = { cert: pem("client.crt"), key: pem("client.key"), ca: pem("ca.crt") };
    // Nobody listens there; and a server whose certificate is not trusted.
    await expect(
      tlsSend("https://127.0.0.1:1/", { method: "PUT", body: "{}", tls }),
    ).rejects.toBeInstanceOf(RequestNotSentError);
    await expect(
      tlsSend(url, { method: "PUT", body: "{}", tls: { cert: tls.cert, key: tls.key } }),
    ).rejects.toBeInstanceOf(RequestNotSentError);
    // Taken by the server, which then hangs up; and one the caller gives up on.
    const hangUp = `${url}?hang-up`;
    const taken = await tlsSend(hangUp, { method: "PUT", body: "{}", tls }).catch(
      (e: unknown) => e,
    );
    expect(taken).toBeInstanceOf(Error);
    expect(taken).not.toBeInstanceOf(RequestNotSentError);
    const ended = new AbortController();
    const waiting = tlsSend(`${url}?wait`, {
      method: "PUT",
      body: "{}",
      tls,
      signal: ended.signal,
    });
    await waited;
    ended.abort();
    const abandoned = await waiting.catch((e: unknown) => e);
    expect(abandoned).toBeInstanceOf(Error);
    expect(abandoned).not.toBeInstanceOf(RequestNotSentError);
  });
});
