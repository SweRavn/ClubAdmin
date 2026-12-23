// SPDX-License-Identifier: AGPL-3.0-only
// Converts any error into an RFC 9457 problem-details response (used by
// ProblemDetailsFilter).

import { isCheckViolation, isRlsViolation } from "@laganda/db";
import { negotiateLocale, translate } from "@laganda/i18n";
import { countRefusal } from "@laganda/server-kit/security-metrics";
import {
  PROBLEM_CONTENT_TYPE,
  type ProblemDetails,
  type ProblemSlug,
  problemSlugForStatus,
  problemTypeUri,
} from "@laganda/shared";
import { HttpException } from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";

import { ProblemError } from "./problem-error.ts";

interface ResolvedProblem {
  slug: ProblemSlug;
  status: number;
  detail?: string | undefined;
  errors?: ProblemDetails["errors"];
  challenge?: ProblemDetails["challenge"];
  /** True for errors we did not anticipate (logged as errors). */
  unexpected: boolean;
}

const FASTIFY_CODES: Record<string, ProblemSlug> = {
  FST_ERR_CTP_BODY_TOO_LARGE: "payload-too-large",
  FST_ERR_CTP_INVALID_MEDIA_TYPE: "unsupported-media-type",
  FST_ERR_CTP_INVALID_CONTENT_LENGTH: "bad-request",
  FST_ERR_CTP_EMPTY_JSON_BODY: "bad-request",
  FST_ERR_CTP_INVALID_JSON_BODY: "bad-request",
};

/** Statuses that say someone asked for what they may not have, or too often. */
const REFUSALS: ReadonlySet<number> = new Set([401, 403, 404, 429]);

export function resolveProblem(error: unknown): ResolvedProblem {
  if (error instanceof ProblemError) {
    return {
      slug: error.slug,
      status: error.status,
      detail: error.detail,
      errors: error.errors,
      challenge: error.challenge,
      unexpected: false,
    };
  }
  // The administrator minimum (P1.15 A3) is checked at commit, after the service returned.
  if (isCheckViolation(error, "club_administrators_minimum")) {
    return { slug: "conflict", status: 409, detail: "administrators_minimum", unexpected: false };
  }
  if (error instanceof HttpException) {
    const status = error.getStatus();
    return { slug: problemSlugForStatus(status), status, unexpected: status >= 500 };
  }
  if (typeof error === "object" && error !== null) {
    const { code, statusCode } = error as { code?: unknown; statusCode?: unknown };
    if (typeof code === "string" && code in FASTIFY_CODES) {
      const slug = FASTIFY_CODES[code] ?? "bad-request";
      return {
        slug,
        status: slug === "payload-too-large" ? 413 : slug === "unsupported-media-type" ? 415 : 400,
        unexpected: false,
      };
    }
    if (code === "FST_ERR_NOT_FOUND") return { slug: "not-found", status: 404, unexpected: false };
    // JSON syntax errors from the body parser carry statusCode 400.
    if (typeof statusCode === "number" && statusCode >= 400 && statusCode < 500) {
      return { slug: problemSlugForStatus(statusCode), status: statusCode, unexpected: false };
    }
  }
  return { slug: "internal", status: 500, unexpected: true };
}

export function buildProblem(resolved: ResolvedProblem, request: FastifyRequest): ProblemDetails {
  const locale = negotiateLocale(request.headers["accept-language"]);
  const problem: ProblemDetails = {
    type: problemTypeUri(resolved.slug),
    title: translate(locale, `problem.${resolved.slug}`),
    status: resolved.status,
    instance: request.url.split("?")[0],
    requestId: request.id,
  };
  if (resolved.detail !== undefined) problem.detail = resolved.detail;
  if (resolved.errors !== undefined) problem.errors = resolved.errors;
  if (resolved.challenge !== undefined) problem.challenge = resolved.challenge;
  return problem;
}

/** Logs the error (redacted, without request data) and sends the problem response. */
export function sendProblem(
  error: unknown,
  request: FastifyRequest,
  reply: FastifyReply,
): FastifyReply {
  const resolved = resolveProblem(error);
  // For the security alerts (infra/docker/observability/alerts.yml).
  if (isRlsViolation(error)) countRefusal("row-security");
  else if (REFUSALS.has(resolved.status)) countRefusal(resolved.slug);
  if (resolved.unexpected) {
    request.log.error({ err: error, requestId: request.id }, "unhandled error");
  } else {
    request.log.debug({ problem: resolved.slug, status: resolved.status }, "request failed");
  }
  if (
    resolved.status === 429 &&
    typeof (error as { retryAfter?: unknown }).retryAfter === "number"
  ) {
    void reply.header("retry-after", String((error as { retryAfter: number }).retryAfter));
  }
  return reply
    .status(resolved.status)
    .type(PROBLEM_CONTENT_TYPE)
    .send(buildProblem(resolved, request));
}
