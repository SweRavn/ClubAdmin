// SPDX-License-Identifier: AGPL-3.0-only
// Creates the Nest application on Fastify with all cross-cutting HTTP
// behaviour. Used by main.ts, the tests and the OpenAPI script.

import "reflect-metadata";

import type { IncomingMessage } from "node:http";

import { setProductName } from "@clubadmin/i18n";
import { createLogger, type Logger } from "@clubadmin/server-kit";
import {
  AUTHZ_VERSION_HEADER,
  DEV_AUTH_WARNING,
  isUuid,
  LOAD_TEST_WARNING,
  uuidv7,
} from "@clubadmin/shared";
import fastifyCors from "@fastify/cors";
import fastifyHelmet from "@fastify/helmet";
import fastifyRateLimit from "@fastify/rate-limit";
import type { DynamicModule, Type } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { metrics } from "@opentelemetry/api";
import { type FastifyReply, type FastifyRequest, LogController } from "fastify";

import { AppModule } from "./app.module.ts";
import type { ApiConfig } from "./config.ts";
import { hasBearer } from "./platform/http/endpoint.ts";
import { API_PREFIX, UNPREFIXED_PATHS } from "./platform/http/prefix.ts";
import { VALKEY_CLIENT, type ValkeyClient } from "./platform/infra/valkey.ts";
import { NestPinoLogger } from "./platform/logging/nest-logger.ts";

export interface CreateAppOptions {
  logger?: Logger;
  /** Extra modules, used by tests to add routes. */
  modules?: (Type | DynamicModule)[];
}

const REQUEST_ID_HEADER = "x-request-id";

/** The header a load test names its simulated client with (LOAD_TEST only). */
export const LOAD_CLIENT_HEADER = "x-load-client";

/**
 * Whom the IP rate limits count: the client IP, or under LOAD_TEST the
 * simulated client the load test names (k6 sends every family's requests
 * from one address, real families come from many). Never outside LOAD_TEST,
 * which refuses to start with a public URL.
 */
export function rateLimitClient(request: FastifyRequest, loadTest: boolean): string {
  if (loadTest) {
    const client = request.headers[LOAD_CLIENT_HEADER];
    if (typeof client === "string" && /^[\w-]{1,64}$/.test(client)) return `load:${client}`;
  }
  return request.ip;
}

/** Accept the proxy's request ID only if it is a UUID; otherwise make a new one. */
export function requestIdFrom(header: string | string[] | undefined): string {
  const value = Array.isArray(header) ? header[0] : header;
  return value !== undefined && isUuid(value) ? value.toLowerCase() : uuidv7();
}

export async function createApp(
  config: ApiConfig,
  options: CreateAppOptions = {},
): Promise<NestFastifyApplication> {
  const logger =
    options.logger ?? createLogger({ service: "clubadmin-api", level: config.LOG_LEVEL });

  setProductName(config.PRODUCT_NAME);

  if (config.DEV_AUTH) logger.warn(DEV_AUTH_WARNING);
  if (config.LOAD_TEST) logger.warn(LOAD_TEST_WARNING);

  const adapter = new FastifyAdapter({
    loggerInstance: logger,
    // Requests are logged once, in onResponse below, without query strings or bodies.
    logController: new LogController({
      disableRequestLogging: true,
      requestIdLogLabel: "requestId",
    }),
    genReqId: (request: IncomingMessage) => requestIdFrom(request.headers[REQUEST_ID_HEADER]),
    bodyLimit: config.BODY_LIMIT_BYTES,
    requestTimeout: config.REQUEST_TIMEOUT_MS,
    connectionTimeout: config.REQUEST_TIMEOUT_MS,
    trustProxy: config.TRUST_PROXY,
    return503OnClosing: true,
  });

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(config, options.modules),
    adapter,
    {
      logger: new NestPinoLogger(logger),
      bufferLogs: false,
      abortOnError: false,
      // Payment webhooks (P1.13) verify their signature on the raw body.
      rawBody: true,
    },
  );
  app.setGlobalPrefix(API_PREFIX, {
    exclude: UNPREFIXED_PATHS.map((p) => `${p.slice(1)}/{*path}`),
  });
  app.enableShutdownHooks();

  const fastify = app.getHttpAdapter().getInstance();

  fastify.addHook("onSend", async (request: FastifyRequest, reply: FastifyReply) => {
    void reply.header(REQUEST_ID_HEADER, request.id);
    // What the caller may do changed when this does (P1.15 A2): the apps refresh.
    if (request.authz?.authzVersion !== undefined) {
      void reply.header(AUTHZ_VERSION_HEADER, request.authz.authzVersion);
    }
  });
  // Server time per route (OpenTelemetry; a no-op without
  // OTEL_EXPORTER_OTLP_ENDPOINT): the p95 alerts against docs/performance.md
  // (infra/docker/observability). The HTTP instrumentation knows no routes.
  const duration = metrics
    .getMeter("clubadmin-api")
    .createHistogram("clubadmin.http.server.duration", {
      unit: "ms",
      description: "Server time per request, by route template",
      advice: {
        explicitBucketBoundaries: [5, 10, 25, 50, 75, 100, 150, 200, 300, 500, 1000, 3000, 10_000],
      },
    });
  fastify.addHook("onResponse", async (request: FastifyRequest, reply: FastifyReply) => {
    // The route template (/api/v1/groups/:groupId), never the raw URL with query string.
    const route = request.routeOptions.url ?? "unmatched";
    request.log.info(
      {
        method: request.method,
        route,
        status: reply.statusCode,
        durationMs: Math.round(reply.elapsedTime),
      },
      "request",
    );
    if (!route.startsWith("/health/")) {
      duration.record(reply.elapsedTime, {
        "http.request.method": request.method,
        "http.route": route,
        "http.response.status_class": `${Math.floor(reply.statusCode / 100)}xx`,
      });
    }
  });

  await app.register(fastifyHelmet, {
    // JSON API: nothing may be framed or loaded.
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    },
    crossOriginResourcePolicy: { policy: "same-site" },
    referrerPolicy: { policy: "no-referrer" },
  });
  await app.register(fastifyCors, {
    origin: config.CORS_ORIGINS,
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    exposedHeaders: [REQUEST_ID_HEADER, AUTHZ_VERSION_HEADER, "retry-after"],
    maxAge: 600,
  });
  const valkey = app.get<ValkeyClient>(VALKEY_CLIENT);
  await app.register(fastifyRateLimit, {
    global: true,
    // Per client IP. Requests with a bearer token get the much higher backstop
    // and their own counter: they are limited per account by the AuthGuard,
    // which also counts rejected tokens against the unauthenticated limit.
    max: (request) => (hasBearer(request) ? config.RATE_LIMIT_IP_BACKSTOP : config.RATE_LIMIT_MAX),
    keyGenerator: (request) =>
      `${hasBearer(request) ? "auth" : "anon"}:${rateLimitClient(request, config.LOAD_TEST)}`,
    timeWindow: config.RATE_LIMIT_WINDOW_MS,
    // Shared across API instances via Valkey; in-memory when Valkey is not configured.
    ...(valkey ? { redis: valkey, nameSpace: `${config.RATE_LIMIT_NAMESPACE}:rate-limit:` } : {}),
    // If Valkey is unreachable, serve the request rather than failing it.
    skipOnError: true,
    // /internal comes from one address (Zitadel, signed): a limit there would
    // be shared by everyone who chooses a password.
    allowList: (request) =>
      request.url.startsWith("/health/") || request.url.startsWith("/internal/"),
    errorResponseBuilder: (_request, context) =>
      Object.assign(new Error("rate limited"), {
        statusCode: 429,
        retryAfter: Math.ceil(context.ttl / 1000),
      }),
  });

  await app.init();
  return app;
}
