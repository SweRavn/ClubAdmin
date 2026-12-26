// SPDX-License-Identifier: AGPL-3.0-only
// Builds the OpenAPI 3.1 document from the @Endpoint declarations.

import {
  OpenApiGeneratorV31,
  OpenAPIRegistry,
  type RouteConfig,
} from "@asteasolutions/zod-to-openapi";
import { PROBLEM_CONTENT_TYPE, ProblemDetailsSchema, PRODUCT_NAME } from "@laganda/shared";

import type { RegisteredEndpoint } from "../http/endpoint-registry.ts";

export type OpenApiDocument = ReturnType<OpenApiGeneratorV31["generateDocument"]>;

const problemResponse = (description: string) => ({
  description,
  content: { [PROBLEM_CONTENT_TYPE]: { schema: ProblemDetailsSchema } },
});

/** Nest-style `:id` path parameters → OpenAPI `{id}`. */
export const toOpenApiPath = (path: string) => path.replace(/:([A-Za-z0-9_]+)/g, "{$1}");

export function buildOpenApiDocument(
  endpoints: readonly RegisteredEndpoint[],
  version: string,
): OpenApiDocument {
  const registry = new OpenAPIRegistry();
  registry.register("ProblemDetails", ProblemDetailsSchema);
  registry.registerComponent("securitySchemes", "bearer", {
    type: "http",
    scheme: "bearer",
    bearerFormat: "JWT",
    description:
      "Access token from the identity provider. Send the ID token issued with it in `X-Id-Token` (ADR 0024).",
  });

  for (const endpoint of endpoints) {
    if (endpoint.hidden) continue;
    const status = endpoint.status ?? (endpoint.method === "POST" ? 201 : 200);
    const isPublic = "public" in endpoint.access;
    const route: RouteConfig = {
      method: endpoint.method.toLowerCase() as RouteConfig["method"],
      path: toOpenApiPath(endpoint.fullPath),
      operationId: `${endpoint.controller.replace(/Controller$/, "")}_${endpoint.handler}`,
      summary: endpoint.summary,
      ...(endpoint.deprecated ? { deprecated: true } : {}),
      ...(endpoint.secondFactor ? { "x-second-factor": true } : {}),
      tags: endpoint.tags ?? [],
      request: {
        ...(endpoint.request?.params ? { params: endpoint.request.params } : {}),
        ...(endpoint.request?.query ? { query: endpoint.request.query } : {}),
        ...(endpoint.request?.body
          ? {
              body: {
                content: { "application/json": { schema: endpoint.request.body } },
                required: true,
              },
            }
          : {}),
      },
      responses: {
        [status]:
          status === 204
            ? { description: "Done" }
            : {
                description: "Success",
                content: {
                  [endpoint.responseType ?? "application/json"]: { schema: endpoint.response },
                },
              },
        ...(isPublic
          ? {}
          : { 401: problemResponse("Not logged in"), 403: problemResponse("Not allowed") }),
        ...("permission" in endpoint.access
          ? { 404: problemResponse("Not found, or not visible to the caller") }
          : {}),
        ...(endpoint.request ? { 400: problemResponse("Invalid request") } : {}),
        429: problemResponse("Too many requests"),
        500: problemResponse("Unexpected error"),
      },
    };
    if (!isPublic) route.security = [{ bearer: [] }];
    if ("permission" in endpoint.access) {
      route.description =
        `Requires permission \`${endpoint.access.permission}\` on the ${endpoint.access.resource}. ` +
        "Answers 404 when the caller has no relationship with the resource's club (or it is a person they may not see), 403 otherwise.";
    }
    registry.registerPath(route);
  }

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: "3.1.0",
    info: {
      title: `${PRODUCT_NAME} API`,
      version,
      license: { name: "AGPL-3.0-only", identifier: "AGPL-3.0-only" },
      description: `REST API of ${PRODUCT_NAME}. Errors use RFC 9457 problem details (application/problem+json).`,
    },
    servers: [{ url: "/" }],
  });
}
