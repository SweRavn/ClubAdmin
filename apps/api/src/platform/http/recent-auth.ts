// SPDX-License-Identifier: AGPL-3.0-only
// Step-up: an endpoint that needs a recent login. Here rather than in the
// identity module, whose guard reads it, so that modules identity depends on
// can use it too.
import { SetMetadata } from "@nestjs/common";

export const RECENT_AUTH = "laganda:recent-auth";

/** The endpoint needs a login within the last `minutes` (403 reauthentication-required otherwise). */
export const RecentAuth = (minutes: number): MethodDecorator & ClassDecorator =>
  SetMetadata(RECENT_AUTH, minutes);

/** Minutes since the last login for an operator's serious actions (ADR 0084 decision 2). */
export const OPERATOR_RECENT_LOGIN_MINUTES = 15;
