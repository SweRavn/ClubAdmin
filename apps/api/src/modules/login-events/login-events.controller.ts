// SPDX-License-Identifier: AGPL-3.0-only
// Called by Zitadel (an Actions v2 target, `pnpm auth:configure`) after a
// failed login, a lockout or a removed second factor. Not reachable from the
// internet: Caddy serves the path on an internal port only, and the payload
// is signed by Zitadel.

import { z } from "@laganda/shared";
import type { RawBodyRequest } from "@nestjs/common";
import { Controller, Req } from "@nestjs/common";
import type { FastifyRequest } from "fastify";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { SIGNATURE_HEADER } from "../../platform/zitadel/signature.ts";
import { LoginEventsService } from "./login-events.service.ts";

@Controller("internal/zitadel")
export class LoginEventsController {
  private readonly events: LoginEventsService;

  constructor(events: LoginEventsService) {
    this.events = events;
  }

  @Endpoint({
    method: "POST",
    path: "login-events",
    summary: "Zitadel's target: counts failed logins, lockouts and removed second factors",
    tags: ["internal"],
    // The signature is checked in the service, on the raw body.
    access: { public: true },
    response: z.object({}),
    status: 200,
    hidden: true,
  })
  async receive(@Req() request: RawBodyRequest<FastifyRequest>): Promise<Record<string, never>> {
    await this.events.receive(
      request.rawBody,
      request.headers[SIGNATURE_HEADER],
      request.id,
      request.log,
    );
    return {};
  }
}
