// SPDX-License-Identifier: AGPL-3.0-only
// What the app does with the signatures: apps/updates/src/server.test.ts.
import { createPrivateKey } from "node:crypto";

import {
  convertCertificateToCertificatePEM,
  convertKeyPairToPEM,
  generateKeyPair,
  generateSelfSignedCodeSigningCertificate,
} from "@expo/code-signing-certificates";
import { describe, expect, it } from "vitest";

import { codeSigningCertificate, Signer, verifySignature } from "./signing.ts";

const DAY = 86_400_000;

function key(validDays = 1) {
  // `unknown`: the package does not ship the types of the library it wraps.
  const keyPair: unknown = generateKeyPair();
  const certificate: unknown = generateSelfSignedCodeSigningCertificate({
    keyPair,
    validityNotBefore: new Date(Date.now() - 10 * DAY),
    validityNotAfter: new Date(Date.now() + validDays * DAY),
    commonName: "test",
  });
  return {
    keyPem: convertKeyPairToPEM(keyPair).privateKeyPEM,
    certificatePem: convertCertificateToCertificatePEM(certificate),
  };
}

const own = key();

describe("Signer", () => {
  it("signs what its certificate verifies", () => {
    const header = new Signer(own).sign("{}");
    expect(verifySignature("{}", header, own.certificatePem)).toBe(true);
    expect(verifySignature("{ }", header, own.certificatePem)).toBe(false);
  });

  it("refuses another certificate's key", () => {
    expect(() => new Signer({ ...own, certificatePem: key().certificatePem })).toThrow(
      "does not belong",
    );
  });

  it("reads a key with a passphrase, and never quotes it", () => {
    const keyPem = createPrivateKey(own.keyPem).export({
      type: "pkcs8",
      format: "pem",
      cipher: "aes-256-cbc",
      passphrase: "right",
    }) as string;
    expect(() => new Signer({ ...own, keyPem, passphrase: "right" })).not.toThrow();
    expect(() => new Signer({ ...own, keyPem, passphrase: "wrong" })).toThrow(
      /^the signing key cannot be read/,
    );
  });

  it("refuses an expired certificate: apps would", () => {
    expect(() => new Signer(key(-1))).toThrow("is valid from");
  });

  it("refuses what is not a certificate", () => {
    expect(() => codeSigningCertificate("no")).toThrow("not a PEM certificate");
  });
});
