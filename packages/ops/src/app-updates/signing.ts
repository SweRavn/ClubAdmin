// SPDX-License-Identifier: AGPL-3.0-only
// Code signing of app updates as expo-updates verifies it: RSASSA-PKCS1-v1_5
// with SHA-256 over the exact bytes of the manifest or directive, in the
// expo-signature header (a structured field), with a self-signed code signing
// certificate compiled into the app.

import {
  createPrivateKey,
  type KeyObject,
  sign as rsaSign,
  verify as rsaVerify,
  X509Certificate,
} from "node:crypto";

import { AppUpdateError } from "./format.ts";

/** codeSigningMetadata in apps/mobile/app.config.ts. */
export const KEY_ID = "main";
export const ALGORITHM = "rsa-v1_5-sha256";
const CODE_SIGNING_OID = "1.3.6.1.5.5.7.3.3";

/** The certificate, if apps accept it: self-signed, for code signing, valid now. */
export function codeSigningCertificate(pem: string, now = new Date()): X509Certificate {
  let certificate: X509Certificate;
  try {
    certificate = new X509Certificate(pem);
  } catch {
    throw new AppUpdateError("the certificate is not a PEM certificate");
  }
  if (certificate.publicKey.asymmetricKeyType !== "rsa") {
    throw new AppUpdateError("the certificate's key is not RSA");
  }
  if (certificate.issuer !== certificate.subject || !certificate.verify(certificate.publicKey)) {
    throw new AppUpdateError("the certificate is not self-signed");
  }
  if (!certificate.keyUsage?.includes(CODE_SIGNING_OID)) {
    throw new AppUpdateError(
      "the certificate is not for code signing (make it with expo-updates codesigning:generate)",
    );
  }
  if (now < new Date(certificate.validFrom) || now > new Date(certificate.validTo)) {
    throw new AppUpdateError(
      `the certificate is valid from ${certificate.validFrom} to ${certificate.validTo}: apps refuse updates outside that time`,
    );
  }
  return certificate;
}

/** Signs for apps built with `certificate`; refuses a key that is not its own. */
export class Signer {
  private readonly key: KeyObject;
  private readonly certificatePem: string;

  constructor(options: { keyPem: string; passphrase?: string; certificatePem: string }) {
    try {
      this.key = createPrivateKey({
        key: options.keyPem,
        ...(options.passphrase ? { passphrase: options.passphrase } : {}),
      });
    } catch {
      // Never the cause: it could quote the key.
      throw new AppUpdateError("the signing key cannot be read (wrong file or passphrase?)");
    }
    this.certificatePem = options.certificatePem;
    if (!codeSigningCertificate(options.certificatePem).checkPrivateKey(this.key)) {
      throw new AppUpdateError(
        "the signing key does not belong to the certificate the app is built with",
      );
    }
  }

  /** The expo-signature header for `body`. */
  sign(body: string): string {
    const signature = rsaSign("sha256", Buffer.from(body, "utf8"), this.key).toString("base64");
    const header = `sig="${signature}", keyid="${KEY_ID}", alg="${ALGORITHM}"`;
    if (!verifySignature(body, header, this.certificatePem)) {
      throw new AppUpdateError("the signature does not verify");
    }
    return header;
  }
}

/** Whether an app built with `certificatePem` accepts `body` with this header. */
export function verifySignature(body: string, header: string, certificatePem: string): boolean {
  const field = (name: string) => new RegExp(`(?:^|, )${name}="([^"]*)"`).exec(header)?.[1];
  const signature = field("sig");
  if (!signature || (field("keyid") ?? "root") !== KEY_ID) return false;
  return rsaVerify(
    "sha256",
    Buffer.from(body, "utf8"),
    codeSigningCertificate(certificatePem).publicKey,
    Buffer.from(signature, "base64"),
  );
}
