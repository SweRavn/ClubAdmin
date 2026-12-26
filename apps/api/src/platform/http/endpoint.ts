// SPDX-License-Identifier: AGPL-3.0-only
// @Endpoint registers a route, its request/response schemas (validation and
// OpenAPI) and its access rule in one place. Every route must use it; a route
// declared with plain @Get/@Post fails at startup (see endpoint-registry.ts).

import type { Permission, z } from "@laganda/shared";
import { applyDecorators, HttpCode, RequestMethod, SetMetadata } from "@nestjs/common";
import { RequestMapping } from "@nestjs/common";
import { RouteConfig } from "@nestjs/platform-fastify";
import type { FastifyRequest } from "fastify";

export const ENDPOINT_METADATA = "laganda:endpoint";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * Which resource the authorization module loads for the policy (from
 * :clubId, :groupId, :personId, :handoverId, :suspensionId, :chatId,
 * :requestId, :paymentId;
 * "platform": the installation).
 */
export type EndpointResource =
  | "platform"
  | "club"
  | "group"
  | "person"
  | "handover"
  | "activity"
  | "event"
  | "administrator_suspension"
  | "chat"
  | "folder"
  | "document"
  | "announcement"
  | "programme"
  | "programme_template"
  | "payment_request"
  | "payment"
  | "invoice"
  | "cash_desk"
  | "booking_request"
  | "public_post"
  | "privacy_case";

/** Metadata of @RequireMfa() (identity module). */
export const REQUIRE_MFA = "laganda:require-mfa";

/**
 * Who may call the endpoint: `public` needs no login, `authenticated` any
 * logged-in person (their own data, e.g. /me), `permission` a permission
 * whose policy the authorization module evaluates against the `resource`
 * (ADR 0006). The AuthGuard (identity module) enforces it; @RequireMfa() and
 * @RecentAuth() add step-up requirements.
 */
export type EndpointAccess =
  | { public: true }
  | { authenticated: true }
  | { permission: Permission; resource: EndpointResource };

export interface EndpointOptions {
  method: HttpMethod;
  path: string;
  summary: string;
  tags?: string[];
  access: EndpointAccess;
  request?: {
    params?: z.ZodObject;
    query?: z.ZodObject;
    body?: z.ZodType;
  };
  /** Successful response body. Output is validated and unknown fields are stripped. */
  response: z.ZodType;
  /** The response's media type when it is not JSON (a CSV export: the handler sets the header). */
  responseType?: "text/csv" | "text/calendar" | "text/plain" | "image/webp" | "application/xml";
  status?: number;
  /**
   * A limit of this route's own (docs/security.md, "Rate limits"): per
   * account for authenticated requests (the AuthGuard, #46), per IP for the
   * others. Per IP, authenticated requests also meet a backstop of
   * ROUTE_IP_BACKSTOP_FACTOR times `max`, for many accounts behind one
   * address (a hall's Wi-Fi, a mobile operator's CGNAT).
   */
  rateLimit?: { max: number; timeWindowMs: number };
  /**
   * An extra per-account budget (docs/security.md, "Rate limits"): "joining"
   * for club search, join requests, invitations and club creation (anti-abuse,
   * ADR 0018); "history" for the history panels and the audit log (P1.9,
   * ADR 0042: reading history must not burden the rest of the system).
   */
  accountLimit?: "joining" | "history";
  /**
   * Sign-up and joining (S.1 part B, ADR 0018): a suspicious request must
   * solve a proof-of-work challenge first (`challenge-required`).
   */
  challenge?: true;
  /**
   * Pages through a club's people (rosters, later exports): also counts
   * against the per-club and per-account bulk-read budgets. Needs a club,
   * group or event resource.
   */
  bulkRead?: boolean;
  /**
   * Restricted clubs (P0.12, entitlements module): by default a read-only
   * club refuses writes and a suspended club everything. "export": always
   * works (data exports, ADR 0013). "exempt": operator endpoints that change
   * the restriction itself.
   */
  clubAccess?: "export" | "exempt";
  /** Replaced by another endpoint; still works (ADR 0029). Marked in the OpenAPI document. */
  deprecated?: true;
  /** Leave out of the OpenAPI document. */
  hidden?: boolean;
}

const METHODS: Record<HttpMethod, RequestMethod> = {
  GET: RequestMethod.GET,
  POST: RequestMethod.POST,
  PUT: RequestMethod.PUT,
  PATCH: RequestMethod.PATCH,
  DELETE: RequestMethod.DELETE,
};

/** A bearer token is present (not yet verified): the per-IP limits' split. */
export const hasBearer = (request: FastifyRequest) =>
  /^Bearer\s+\S/i.test(request.headers.authorization ?? "");

/** A route's limit per IP for authenticated requests: this many times its per-account limit. */
export const ROUTE_IP_BACKSTOP_FACTOR = 20;

/** The per-IP limit of a route with its own `rateLimit` (@fastify/rate-limit). */
export function routeIpLimit(max: number): (request: FastifyRequest) => number {
  return (request) => (hasBearer(request) ? max * ROUTE_IP_BACKSTOP_FACTOR : max);
}

export function Endpoint(options: EndpointOptions): MethodDecorator {
  const decorators: (MethodDecorator | ClassDecorator)[] = [
    RequestMapping({ path: options.path, method: METHODS[options.method] }),
    SetMetadata(ENDPOINT_METADATA, options),
    HttpCode(options.status ?? (options.method === "POST" ? 201 : 200)),
  ];
  if (options.rateLimit) {
    decorators.push(
      RouteConfig({
        rateLimit: {
          max: routeIpLimit(options.rateLimit.max),
          timeWindow: options.rateLimit.timeWindowMs,
        },
      }),
    );
  }
  return applyDecorators(...decorators);
}
