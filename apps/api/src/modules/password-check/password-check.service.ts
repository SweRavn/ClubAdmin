// SPDX-License-Identifier: AGPL-3.0-only
// Has a new password appeared in a known data breach (S.1 part A, ADR 0005)?
// Asks Have I Been Pwned's range API with the first five hex characters of
// the password's SHA-1 and compares the rest here, so neither the password
// nor its hash leaves the API. The password, the hash and the prefix are
// never logged, stored in the database or put in an error message; only the
// range answers are cached, in Valkey, by prefix.
//
// Fails open (the maintainer's decision, 2026-12-13): when the answer is not
// available the password is accepted, the reason logged and counted.

import { createHash } from "node:crypto";

import { Inject, Injectable, Logger } from "@nestjs/common";
import { metrics } from "@opentelemetry/api";
import type { FastifyBaseLogger } from "fastify";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { VALKEY_CLIENT, type ValkeyClient } from "../../platform/infra/valkey.ts";
import { verifyZitadelSignature } from "../../platform/zitadel/signature.ts";
import { newPasswords } from "./zitadel-target.ts";

/** The whole request to the range API. */
const TIMEOUT_MS = 2_000;
const CACHE_SECONDS = 6 * 3600;
/** A padded answer is 800–1000 lines of about 40 characters. */
const MAX_ANSWER_BYTES = 512 * 1024;

export type PasswordVerdict = "accepted" | "breached";

type UnavailableReason =
  "signature" | "not_configured" | "payload" | "timeout" | "status" | "answer" | "network";

class Unavailable extends Error {
  readonly reason: UnavailableReason;
  constructor(reason: UnavailableReason) {
    super(reason);
    this.reason = reason;
  }
}

/** The suffixes of a range answer that were breached; padding has the count 0. */
export function breachedSuffixes(answer: string): Set<string> {
  const suffixes = new Set<string>();
  for (const line of answer.split("\n")) {
    const match = /^([0-9A-F]{35}):(\d+)$/i.exec(line.trim());
    if (match && Number(match[2]) > 0) suffixes.add(match[1]!.toUpperCase());
  }
  return suffixes;
}

@Injectable()
export class PasswordCheckService {
  private readonly config: ApiConfig;
  private readonly valkey: ValkeyClient;
  private readonly checks = metrics
    .getMeter("laganda-api")
    .createCounter("laganda.password_breach.checks", {
      description: "Breached-password checks by outcome (accepted, breached, unavailable)",
    });

  constructor(@Inject(API_CONFIG) config: ApiConfig, @Inject(VALKEY_CLIENT) valkey: ValkeyClient) {
    this.config = config;
    this.valkey = valkey;
    if (config.PASSWORD_BREACH_CHECK === "on" && !config.ZITADEL_PASSWORD_CHECK_KEY) {
      new Logger("password-check").warn(
        "PASSWORD_BREACH_CHECK is on without ZITADEL_PASSWORD_CHECK_KEY (pnpm auth:configure): new passwords are not checked",
      );
    }
  }

  /** A request from Zitadel's target, before Zitadel carries it out. */
  async checkZitadelRequest(
    rawBody: Buffer | undefined,
    signature: string | string[] | undefined,
    log: Pick<FastifyBaseLogger, "warn">,
  ): Promise<PasswordVerdict> {
    if (this.config.PASSWORD_BREACH_CHECK === "off") return "accepted";
    let subject: string | undefined;
    try {
      const key = this.config.ZITADEL_PASSWORD_CHECK_KEY;
      if (!key) throw new Unavailable("not_configured");
      if (!rawBody || !verifyZitadelSignature(signature, rawBody, key))
        throw new Unavailable("signature");
      const request = parseRequest(rawBody);
      subject = subjectOf(request);
      for (const password of newPasswords(request)) {
        if (await this.isBreached(password)) {
          this.checks.add(1, { outcome: "breached" });
          return "breached";
        }
      }
      this.checks.add(1, { outcome: "accepted" });
      return "accepted";
    } catch (error) {
      // Only our own reason: a library's message could name the URL (the prefix).
      const reason = error instanceof Unavailable ? error.reason : "network";
      this.checks.add(1, { outcome: "unavailable", reason });
      // The Zitadel user's ID (accounts.idp_subject) when the request names one.
      log.warn({ reason, subject }, "password breach check unavailable");
      return "accepted";
    }
  }

  private async isBreached(password: string): Promise<boolean> {
    const hash = createHash("sha1").update(password, "utf8").digest("hex").toUpperCase();
    return (await this.range(hash.slice(0, 5))).has(hash.slice(5));
  }

  private async range(prefix: string): Promise<Set<string>> {
    const key = `laganda:password-range:${prefix}`;
    const cached = await this.valkey?.get(key).catch(() => null);
    if (cached) return new Set(cached.split(","));
    const suffixes = breachedSuffixes(await this.fetchRange(prefix));
    // Every real prefix has breached passwords: an answer without any is not one.
    if (suffixes.size === 0) throw new Unavailable("answer");
    await this.valkey
      ?.set(key, [...suffixes].join(","), "EX", CACHE_SECONDS)
      .catch(() => undefined);
    return suffixes;
  }

  private async fetchRange(prefix: string): Promise<string> {
    const base = this.config.PASSWORD_BREACH_RANGE_URL.replace(/\/$/, "");
    try {
      const response = await fetch(`${base}/range/${prefix}`, {
        // Padding hides the number of matches from someone watching the traffic.
        headers: { "Add-Padding": "true", "User-Agent": "password-breach-check" },
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Unavailable("status");
      const answer = await response.text();
      if (answer.length > MAX_ANSWER_BYTES) throw new Unavailable("answer");
      return answer;
    } catch (error) {
      if (error instanceof Unavailable) throw error;
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      throw new Unavailable(timedOut ? "timeout" : "network");
    }
  }
}

function parseRequest(rawBody: Buffer): unknown {
  try {
    const request = (JSON.parse(rawBody.toString("utf8")) as { request?: unknown } | null)?.request;
    if (request && typeof request === "object") return request;
  } catch {
    // Below: JSON.parse's message quotes the text.
  }
  throw new Unavailable("payload");
}

function subjectOf(request: unknown): string | undefined {
  const { userId } = request as { userId?: unknown };
  return typeof userId === "string" && /^[\w-]{1,64}$/.test(userId) ? userId : undefined;
}
