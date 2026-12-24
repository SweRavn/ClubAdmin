// SPDX-License-Identifier: AGPL-3.0-only
// Counts Zitadel's login events for the security alerts (S.3,
// infra/docker/observability/alerts.yml). The counters name the kind of
// event only; a removed second factor and a lockout are also logged with
// the Zitadel user's ID (accounts.idp_subject), to find the account by.

import { ZITADEL_LOGIN_EVENTS } from "@laganda/shared";
import { Inject, Injectable } from "@nestjs/common";
import { metrics } from "@opentelemetry/api";
import type { FastifyBaseLogger } from "fastify";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { verifyZitadelSignature } from "../../platform/zitadel/signature.ts";
import { AccountsService } from "../accounts/index.ts";
import { AuthorizationService } from "../authorization/index.ts";

/**
 * Whose second factor was removed: someone with a club-wide role or an
 * operator (yes), anyone else (no), or a Zitadel user without an account
 * here (unknown): Zitadel's own administrators are such users.
 */
type Elevated = "yes" | "no" | "unknown";

@Injectable()
export class LoginEventsService {
  private readonly config: ApiConfig;
  private readonly accounts: AccountsService;
  private readonly authorization: AuthorizationService;
  private readonly events = metrics.getMeter("laganda-api").createCounter("laganda.login.events", {
    description:
      "Zitadel's login events by kind (password_failed, second_factor_failed, locked, second_factor_removed)",
  });

  constructor(
    @Inject(API_CONFIG) config: ApiConfig,
    accounts: AccountsService,
    authorization: AuthorizationService,
  ) {
    this.config = config;
    this.accounts = accounts;
    this.authorization = authorization;
  }

  async receive(
    rawBody: Buffer | undefined,
    signature: string | string[] | undefined,
    requestId: string,
    log: Pick<FastifyBaseLogger, "warn">,
  ): Promise<void> {
    const key = this.config.ZITADEL_LOGIN_EVENTS_KEY;
    if (!key || !rawBody || !verifyZitadelSignature(signature, rawBody, key)) {
      log.warn({ reason: key ? "signature" : "not_configured" }, "login event ignored");
      return;
    }
    const { type, subject } = parseEvent(rawBody);
    const kind = type === undefined ? undefined : ZITADEL_LOGIN_EVENTS[type];
    if (!kind) return;
    if (kind !== "second_factor_removed") {
      this.events.add(1, { event: kind });
      if (kind === "locked") log.warn({ subject }, "account locked after failed logins");
      return;
    }
    const elevated = await this.elevated(subject, requestId);
    this.events.add(1, { event: kind, elevated });
    log.warn({ subject, elevated }, "second factor removed");
  }

  private async elevated(subject: string | undefined, requestId: string): Promise<Elevated> {
    const account = subject ? await this.accounts.findBySubject(subject) : null;
    if (!account) return "unknown";
    const { actor } = await this.authorization.forPerson(account.personId, requestId);
    return actor.relationships.operator || actor.relationships.roles.length > 0 ? "yes" : "no";
  }
}

/** The event's type and the user it is about; nothing else is read. */
function parseEvent(rawBody: Buffer): { type?: string; subject?: string } {
  try {
    const event = JSON.parse(rawBody.toString("utf8")) as Record<string, unknown> | null;
    const { event_type: type, aggregateID: subject } = event ?? {};
    return {
      ...(typeof type === "string" ? { type } : {}),
      ...(typeof subject === "string" && /^[\w-]{1,64}$/.test(subject) ? { subject } : {}),
    };
  } catch {
    return {};
  }
}
