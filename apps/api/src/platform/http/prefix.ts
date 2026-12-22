// SPDX-License-Identifier: AGPL-3.0-only
/**
 * All API routes live under /api/v1, except health checks, calendar feeds (P1.11) and
 * what other services of the installation call (/internal, never through
 * Caddy's public hosts).
 */
export const API_PREFIX = "api/v1";
export const UNPREFIXED_PATHS = ["/health", "/cal", "/internal"];
