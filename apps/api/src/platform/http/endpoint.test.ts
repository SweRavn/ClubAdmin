// SPDX-License-Identifier: AGPL-3.0-only
import type { FastifyRequest } from "fastify";
import { describe, expect, it } from "vitest";

import { ROUTE_IP_BACKSTOP_FACTOR, routeIpLimit } from "./endpoint.ts";

const request = (authorization?: string) =>
  ({ headers: authorization ? { authorization } : {} }) as unknown as FastifyRequest;

describe("a route's own limit per IP (#46)", () => {
  it("is the limit itself without a login", () => {
    expect(routeIpLimit(60)(request())).toBe(60);
    expect(routeIpLimit(60)(request("Basic abc"))).toBe(60);
  });

  it("is a backstop many times higher for signed-in requests (counted per account)", () => {
    expect(ROUTE_IP_BACKSTOP_FACTOR).toBe(20);
    expect(routeIpLimit(60)(request("Bearer token"))).toBe(1200);
  });
});
