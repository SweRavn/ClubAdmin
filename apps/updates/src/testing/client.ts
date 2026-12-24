// SPDX-License-Identifier: AGPL-3.0-only
// The app's side of an update check, for tests: what expo-updates 57 sends,
// and how it reads and verifies the answer (FileDownloader, CodeSigning
// Configuration and SignatureHeaderInfo in its Android source; iOS does the
// same). Independent of the code that signs (packages/ops).

import { createHash, createVerify } from "node:crypto";

import {
  convertCertificatePEMToCertificate,
  convertCertificateToCertificatePEM,
  convertKeyPairToPEM,
  generateKeyPair,
  generateSelfSignedCodeSigningCertificate,
} from "@expo/code-signing-certificates";
import { parseDictionary } from "structured-headers";

export interface TestKey {
  keyPem: string;
  certificatePem: string;
}

/** As `expo-updates codesigning:generate` makes them. */
export function testKey(): TestKey {
  // `unknown`: the package does not ship the types of the library it wraps.
  const keyPair: unknown = generateKeyPair();
  const certificate: unknown = generateSelfSignedCodeSigningCertificate({
    keyPair,
    validityNotBefore: new Date(Date.now() - 86_400_000),
    validityNotAfter: new Date(Date.now() + 86_400_000),
    commonName: "test",
  });
  return {
    keyPem: convertKeyPairToPEM(keyPair).privateKeyPEM,
    certificatePem: convertCertificateToCertificatePEM(certificate),
  };
}

export interface TestApp {
  platform: "android" | "ios";
  channel: string;
  runtimeVersion: string;
  /** The update it runs. */
  current?: { id: string; createdAt: string };
  certificatePem: string;
}

export function checkHeaders(app: TestApp): Record<string, string> {
  return {
    accept: "multipart/mixed,application/expo+json,application/json",
    "expo-platform": app.platform,
    "expo-protocol-version": "1",
    "expo-api-version": "1",
    "expo-updates-environment": "BARE",
    "expo-json-error": "true",
    "expo-runtime-version": app.runtimeVersion,
    "expo-channel-name": app.channel,
    "expo-expect-signature": 'sig, keyid="main", alg="rsa-v1_5-sha256"',
    ...(app.current ? { "expo-current-update-id": app.current.id } : {}),
  };
}

export interface Answer {
  status: number;
  headers: Record<string, string | undefined>;
  body: string;
}

export interface Manifest {
  id: string;
  createdAt: string;
  runtimeVersion: string;
  launchAsset: { url: string; hash: string; key: string };
  assets: { url: string; hash: string; key: string; fileExtension: string }[];
  extra: {
    expoClient: Record<string, unknown>;
    update: { commit: string; criticalSince: string | null };
  };
}

export type Received =
  | { kind: "none" }
  | { kind: "update"; manifest: Manifest }
  | { kind: "embedded"; commitTime: string };

/** What the app makes of the answer; throws where the app would refuse it. */
export function receive(app: TestApp, answer: Answer): Received {
  if (answer.status === 204 && answer.headers["expo-protocol-version"] === "1") {
    return { kind: "none" };
  }
  if (answer.status !== 200) throw new Error(`HTTP ${answer.status}`);
  const boundary = /^multipart\/mixed; boundary=(.+)$/.exec(answer.headers["content-type"] ?? "");
  if (!boundary) throw new Error("not multipart");
  const [part] = answer.body.split(`--${boundary[1]!}`).slice(1, -1);
  const [head, ...rest] = part!.replace(/^\r\n/, "").split("\r\n\r\n");
  const body = rest.join("\r\n\r\n").replace(/\r\n$/, "");
  const headers = Object.fromEntries(
    head!.split("\r\n").map((line) => {
      const colon = line.indexOf(":");
      return [line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim()];
    }),
  );
  verify(app.certificatePem, headers["expo-signature"], body);

  const name = /name="([^"]+)"/.exec(headers["content-disposition"] ?? "")?.[1];
  if (name === "manifest") {
    const manifest = JSON.parse(body) as Manifest;
    if (manifest.runtimeVersion !== app.runtimeVersion) return { kind: "none" };
    return newer(app, manifest.createdAt) ? { kind: "update", manifest } : { kind: "none" };
  }
  if (name === "directive") {
    const directive = JSON.parse(body) as { type: string; parameters: { commitTime: string } };
    if (directive.type !== "rollBackToEmbedded") throw new Error(`directive ${directive.type}`);
    const { commitTime } = directive.parameters;
    return newer(app, commitTime) ? { kind: "embedded", commitTime } : { kind: "none" };
  }
  throw new Error(`part ${name}`);
}

const newer = (app: TestApp, time: string) =>
  !app.current || new Date(time) > new Date(app.current.createdAt);

function verify(certificatePem: string, header: string | undefined, body: string): void {
  if (!header) throw new Error("No expo-signature header specified");
  const field = parseDictionary(header);
  const text = (key: string) => {
    const value = field.get(key)?.[0];
    return typeof value === "string" ? value : undefined;
  };
  const signature = text("sig");
  if (!signature) throw new Error("Structured field sig not found in expo-signature header");
  if ((text("keyid") ?? "root") !== "main") {
    throw new Error("Key with keyid from signature not found in client configuration");
  }
  if ((text("alg") ?? "rsa-v1_5-sha256") !== "rsa-v1_5-sha256") throw new Error("alg");
  // Throws unless it is a certificate; the app also checks its dates and use.
  convertCertificatePEMToCertificate(certificatePem);
  if (!createVerify("RSA-SHA256").update(body, "utf8").verify(certificatePem, signature, "base64"))
    throw new Error("Manifest download was successful, but signature was incorrect");
}

/** The app refuses a file whose hash is not the manifest's. */
export const fileHash = (data: Buffer) => createHash("sha256").update(data).digest("base64url");
