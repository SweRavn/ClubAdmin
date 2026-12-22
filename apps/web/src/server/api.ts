// SPDX-License-Identifier: AGPL-3.0-only
// Server-to-server calls from the BFF to the API with the session's tokens.

import { onBehalfApplies } from "@clubadmin/api-client";
import {
  CHALLENGE_SOLUTION_HEADER,
  CHALLENGE_UNAVAILABLE_HEADER,
  ID_TOKEN_HEADER,
  ON_BEHALF_OF_HEADER,
} from "@clubadmin/shared";

import { webConfig } from "./config.ts";

export interface ApiTokens {
  accessToken: string;
  idToken: string | null;
}

export function apiUrl(path: string): string {
  return `${webConfig().API_INTERNAL_URL.replace(/\/$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
}

export function authHeaders(tokens: ApiTokens): Record<string, string> {
  return {
    authorization: `Bearer ${tokens.accessToken}`,
    ...(tokens.idToken ? { [ID_TOKEN_HEADER]: tokens.idToken } : {}),
  };
}

export async function apiFetch(
  path: string,
  tokens: ApiTokens | null,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: BodyInit | null;
    requestId?: string;
    /** The ward to act for (only sent where it applies, see onBehalfApplies). */
    onBehalfOf?: string | null;
    /**
     * The browser's X-Forwarded-For (as Caddy set it): the API trusts the web
     * server as a proxy and rate-limits the browser, not the web server (#11).
     */
    forwardedFor?: string | null;
    /** The browser's solved challenge, or "unavailable" without JavaScript (S.1). */
    challenge?: { solution: string } | "unavailable" | null;
  } = {},
): Promise<Response> {
  return fetch(apiUrl(path), {
    method: init.method ?? "GET",
    headers: {
      accept: "application/json",
      ...(tokens ? authHeaders(tokens) : {}),
      ...(init.requestId ? { "x-request-id": init.requestId } : {}),
      ...(init.forwardedFor ? { "x-forwarded-for": init.forwardedFor } : {}),
      ...(init.onBehalfOf && onBehalfApplies(path)
        ? { [ON_BEHALF_OF_HEADER]: init.onBehalfOf }
        : {}),
      ...(init.challenge === "unavailable"
        ? { [CHALLENGE_UNAVAILABLE_HEADER]: "1" }
        : init.challenge
          ? { [CHALLENGE_SOLUTION_HEADER]: init.challenge.solution }
          : {}),
      ...init.headers,
    },
    body: init.body ?? null,
    cache: "no-store",
    redirect: "manual",
  });
}
