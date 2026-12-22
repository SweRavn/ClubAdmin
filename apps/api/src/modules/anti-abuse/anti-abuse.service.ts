// SPDX-License-Identifier: AGPL-3.0-only
// Anti-abuse on sign-up and joining (S.1 part B, ADR 0018; docs/security.md,
// "Rate limits"): which requests are suspicious and must solve a challenge,
// how many clubs one email domain may create a day on the hosted service,
// and the operators' suspicious address ranges. Nothing personal is stored:
// counters under IDs, addresses and keyed hashes, all with an end.

import { createHmac, hkdfSync, randomBytes } from "node:crypto";

import { type ActorContext, audit, type Database, isUniqueViolation } from "@clubadmin/db";
import {
  CHALLENGE_SOLUTION_HEADER,
  CHALLENGE_UNAVAILABLE_HEADER,
  type CreateSuspiciousNetworkInput,
  isUuid,
  SUSPICIOUS_NETWORK_LIMITS,
} from "@clubadmin/shared";
import { metrics } from "@opentelemetry/api";
import type { FastifyRequest } from "fastify";

import type { ApiConfig } from "../../config.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import { ProblemError } from "../../platform/http/problem-error.ts";
import type { RateLimiter, RateLimitRule } from "../../platform/http/rate-limiter.ts";
import type { ValkeyClient } from "../../platform/infra/valkey.ts";
import * as repo from "./anti-abuse.repository.ts";
import { Challenges } from "./challenges.ts";
import { publicEmailDomains, registeredDomain } from "./email-domains.ts";
import { addressKey, networkMatcher, parseNetwork } from "./networks.ts";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const REFRESH_MS = 60_000;

/** When a UUIDv7 was made: every account ID carries it (ADR 0020), so no query is needed. */
export const createdAtOf = (id: string): number =>
  isUuid(id) && id[14] === "7" ? Number.parseInt(id.replace("-", "").slice(0, 12), 16) : 0;

export type SuspicionReason = "account" | "address" | "new_account" | "network";

export interface Caller {
  accountId: string | null;
  personId: string;
}

export class AntiAbuseService {
  private readonly db: Database | undefined;
  private readonly limiter: RateLimiter;
  private readonly challenges: Challenges;
  private readonly enabled: boolean;
  private readonly domainKey: Buffer;
  private readonly publicDomains: ReadonlySet<string>;
  private readonly rules: Record<
    "account" | "address" | "unchallengedAccount" | "unchallengedAddress" | "domain" | "public",
    RateLimitRule
  >;
  private readonly hosted: boolean;
  private inSuspiciousNetwork: (ip: string) => boolean = () => false;
  private timer: NodeJS.Timeout | undefined;
  private readonly outcomes = metrics
    .getMeter("clubadmin-api")
    .createCounter("clubadmin.challenges", {
      description:
        "Challenges on suspicious sign-up and joining requests (issued, solved, failed, unchallenged)",
    });
  private readonly domainRefusals = metrics
    .getMeter("clubadmin-api")
    .createCounter("clubadmin.club_creation.domain_refusals", {
      description: "Club creations refused by the limit per email domain",
    });

  constructor(
    db: Database | undefined,
    options: { config: ApiConfig; limiter: RateLimiter; valkey: ValkeyClient },
  ) {
    const { config, limiter, valkey } = options;
    this.db = db;
    this.limiter = limiter;
    this.enabled = config.ANTI_ABUSE_CHALLENGE === "on" && !config.LOAD_TEST;
    this.hosted = config.DEPLOYMENT_MODE === "hosted";
    // Without the key (development, one instance) the counters and open
    // challenges start afresh with the process.
    const secret = config.BLIND_INDEX_KEY ?? randomBytes(32).toString("base64");
    const derive = (purpose: string) =>
      Buffer.from(hkdfSync("sha256", secret, "", `clubadmin/anti-abuse/${purpose}`, 32));
    this.domainKey = derive("email-domain");
    this.challenges = new Challenges({
      key: derive("challenge"),
      bits: config.ANTI_ABUSE_CHALLENGE_BITS,
      valkey,
      namespace: config.RATE_LIMIT_NAMESPACE,
    });
    this.publicDomains = publicEmailDomains(config.PUBLIC_EMAIL_DOMAINS);
    const hourly = (name: string, max: number) => ({ name, max, windowMs: HOUR_MS });
    this.rules = {
      account: hourly("suspicion-account", config.ANTI_ABUSE_SOFT_ACCOUNT_MAX),
      address: hourly("suspicion-address", config.ANTI_ABUSE_SOFT_IP_MAX),
      unchallengedAccount: hourly(
        "unchallenged-account",
        config.RATE_LIMIT_UNCHALLENGED_ACCOUNT_MAX,
      ),
      unchallengedAddress: hourly("unchallenged-address", config.RATE_LIMIT_UNCHALLENGED_IP_MAX),
      domain: { name: "club-domain", max: config.CLUB_CREATIONS_PER_DOMAIN_DAY, windowMs: DAY_MS },
      public: {
        name: "club-domain",
        max: config.CLUB_CREATIONS_PER_PUBLIC_DOMAIN_DAY,
        windowMs: DAY_MS,
      },
    };
  }

  // --- Challenges ----------------------------------------------------------------

  /**
   * Lets an unsuspicious request through without a round trip; a suspicious
   * one needs a solved challenge (428 with one otherwise). `route` is the
   * method and route template.
   */
  async check(request: FastifyRequest, route: string, caller: Caller | null): Promise<void> {
    if (!this.enabled) return;
    const subject = caller ? `a:${caller.accountId ?? caller.personId}` : null;
    const scope = `${route}|${subject ?? "public"}`;
    const solution = request.headers[CHALLENGE_SOLUTION_HEADER];
    if (typeof solution === "string") {
      if (await this.challenges.redeem(solution, scope)) {
        this.outcomes.add(1, { outcome: "solved" });
        return;
      }
      this.outcomes.add(1, { outcome: "failed" });
    }
    const address = addressKey(request.ip);
    const reasons = await this.suspicion(request.ip, address, subject, caller);
    if (reasons.length === 0) return;
    if (
      request.headers[CHALLENGE_UNAVAILABLE_HEADER] === "1" &&
      (await this.unchallenged(address, subject))
    ) {
      this.outcomes.add(1, { outcome: "unchallenged" });
      return;
    }
    this.outcomes.add(1, { outcome: "issued", reason: reasons[0]! });
    // The reasons and the route only: never the address.
    request.log.info({ reasons, route }, "challenge issued");
    throw new ProblemError("challenge-required", {
      detail: "challenge_required",
      challenge: this.challenges.issue(scope),
    });
  }

  private async suspicion(
    ip: string,
    address: string,
    subject: string | null,
    caller: Caller | null,
  ): Promise<SuspicionReason[]> {
    const reasons: SuspicionReason[] = [];
    const [byAddress, byAccount] = await Promise.all([
      this.limiter.hit(this.rules.address, address),
      subject ? this.limiter.hit(this.rules.account, subject) : null,
    ]);
    if (this.inSuspiciousNetwork(ip)) reasons.push("network");
    if (byAccount && !byAccount.allowed) reasons.push("account");
    if (!byAddress.allowed) reasons.push("address");
    if (caller?.accountId && Date.now() - createdAtOf(caller.accountId) < HOUR_MS) {
      reasons.push("new_account");
    }
    return reasons;
  }

  /** The small budget of clients without JavaScript, per address and per account. */
  private async unchallenged(address: string, subject: string | null): Promise<boolean> {
    if (!(await this.limiter.hit(this.rules.unchallengedAddress, address)).allowed) return false;
    return (
      subject === null || (await this.limiter.hit(this.rules.unchallengedAccount, subject)).allowed
    );
  }

  // --- Club creation per email domain (hosted service) ----------------------------

  /**
   * Runs `create` within the domain's daily limit; one that fails does not
   * count. The domain is only a keyed hash in the counter: a personal domain
   * identifies a person.
   */
  async withinDomainLimit<T>(email: string | null, create: () => Promise<T>): Promise<T> {
    const domain = this.hosted && email ? registeredDomain(email) : null;
    if (!domain) return create();
    const rule = this.publicDomains.has(domain) ? this.rules.public : this.rules.domain;
    const subject = createHmac("sha256", this.domainKey).update(domain).digest("base64url");
    const { allowed, retryAfter } = await this.limiter.hit(rule, subject);
    if (!allowed) {
      await this.limiter.release(rule, subject);
      this.domainRefusals.add(1);
      throw new DomainError("club_creation_domain_limit", { retryAfter });
    }
    try {
      return await create();
    } catch (error) {
      await this.limiter.release(rule, subject);
      throw error;
    }
  }

  /** Does this installation limit club creation per email domain? */
  get limitsDomains(): boolean {
    return this.hosted;
  }

  // --- The operators' address ranges ----------------------------------------------

  /** Keeps a copy in memory, refreshed every minute, so that no request reads the table. */
  async start(): Promise<void> {
    if (!this.enabled || !this.db) return;
    await this.refresh();
    this.timer = setInterval(() => void this.refresh(), REFRESH_MS);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
  }

  /** Also deletes what has ended. An error keeps the copy from the last time. */
  async refresh(): Promise<void> {
    if (!this.db) return;
    try {
      const networks = await this.db.withSystem("suspicious-networks", {}, async (tx) => {
        await repo.removeExpired(tx);
        return repo.activeNetworks(tx);
      });
      this.inSuspiciousNetwork = networkMatcher(networks);
    } catch {
      // The database's health is reported by /health/ready.
    }
  }

  networks(
    operator: ActorContext,
    query: { cursor?: string | undefined; limit: number },
  ): Promise<{ rows: repo.SuspiciousNetworkRow[]; nextCursor: string | null }> {
    return this.database().withActor(operator, async (tx) => {
      const rows = await repo.page(tx, { cursor: query.cursor ?? null, limit: query.limit + 1 });
      const page = rows.slice(0, query.limit);
      return {
        rows: page,
        nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }

  async addNetwork(
    operator: ActorContext,
    input: CreateSuspiciousNetworkInput,
  ): Promise<repo.SuspiciousNetworkRow> {
    const network = parseNetwork(input.network);
    if (!network) throw new DomainError("suspicious_network_invalid");
    let row: repo.SuspiciousNetworkRow;
    try {
      row = await this.database().withActor(operator, async (tx) => {
        await repo.removeExpired(tx);
        if ((await repo.count(tx)) >= SUSPICIOUS_NETWORK_LIMITS.entries) {
          throw new DomainError("suspicious_networks_full");
        }
        const added = await repo.insert(tx, { network, note: input.note, days: input.days });
        await audit.record(tx, {
          action: "suspicious_network.added",
          resourceType: "suspicious_network",
          resourceId: added.id,
        });
        return added;
      });
    } catch (error) {
      if (isUniqueViolation(error, "suspicious_networks_network_key")) {
        throw new DomainError("suspicious_network_exists");
      }
      throw error;
    }
    await this.refresh();
    return row;
  }

  async removeNetwork(operator: ActorContext, id: string): Promise<void> {
    await this.database().withActor(operator, async (tx) => {
      if (!(await repo.remove(tx, id))) throw new DomainError("not_found");
      await audit.record(tx, {
        action: "suspicious_network.removed",
        resourceType: "suspicious_network",
        resourceId: id,
      });
    });
    await this.refresh();
  }

  private database(): Database {
    if (!this.db) throw new ProblemError("unavailable");
    return this.db;
  }
}
