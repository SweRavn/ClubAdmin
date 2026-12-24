// SPDX-License-Identifier: AGPL-3.0-only
// Called by Zitadel (an Actions v2 target, `pnpm auth:configure`) before it
// stores a new password. Not reachable from the internet: Caddy serves the
// path on an internal port only, and the payload is signed by Zitadel.

import { PASSWORD_BREACHED, z } from "@laganda/shared";
import type { RawBodyRequest } from "@nestjs/common";
import { Controller, Req } from "@nestjs/common";
import type { FastifyRequest } from "fastify";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { SIGNATURE_HEADER } from "../../platform/zitadel/signature.ts";
import { PasswordCheckService } from "./password-check.service.ts";

/** Zitadel's way for a target to refuse: 200 with the status and message for its caller. */
const TargetAnswerSchema = z.object({
  forwardedStatusCode: z.number().int().optional(),
  forwardedErrorMessage: z.string().optional(),
});

@Controller("internal/zitadel")
export class PasswordCheckController {
  private readonly passwords: PasswordCheckService;

  constructor(passwords: PasswordCheckService) {
    this.passwords = passwords;
  }

  @Endpoint({
    method: "POST",
    path: "password-check",
    summary: "Zitadel's target: refuses new passwords from known data breaches",
    tags: ["internal"],
    // The signature is checked in the service, on the raw body.
    access: { public: true },
    response: TargetAnswerSchema,
    status: 200,
    hidden: true,
  })
  async check(
    @Req() request: RawBodyRequest<FastifyRequest>,
  ): Promise<z.infer<typeof TargetAnswerSchema>> {
    const verdict = await this.passwords.checkZitadelRequest(
      request.rawBody,
      request.headers[SIGNATURE_HEADER],
      request.log,
    );
    if (verdict === "accepted") return {};
    return {
      forwardedStatusCode: 400,
      forwardedErrorMessage: `${PASSWORD_BREACHED}: this password has appeared in a known data breach, choose another one`,
    };
  }
}
