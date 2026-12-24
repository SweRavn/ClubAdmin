// SPDX-License-Identifier: AGPL-3.0-only
// The public side of app updates (P3.17, ADR 0028): read only. Publishing
// goes through the database and the object storage, never through here, and
// nothing here can sign.

import { Readable } from "node:stream";

import type { Logger } from "@laganda/server-kit";
import type { StoredObject } from "@laganda/server-kit/object-storage";
import Fastify, { type FastifyInstance } from "fastify";

import { Counts } from "./counts.ts";
import { CheckHeadersSchema, multipart, PROTOCOL_HEADERS } from "./protocol.ts";
import type { FindRelease } from "./releases.ts";

export interface UpdatesServerOptions {
  logger: Logger;
  find: FindRelease;
  /** Opens a file of the bucket; null when there is none. */
  open: (key: string) => Promise<StoredObject | null>;
  ping: () => Promise<void>;
}

export function createUpdatesServer(options: UpdatesServerOptions): FastifyInstance {
  const { logger } = options;
  const counts = new Counts(logger);
  // No request log: it would hold addresses.
  const app = Fastify({
    logger: false,
    bodyLimit: 1024,
    requestTimeout: 30_000,
    routerOptions: { maxParamLength: 64 },
  });
  app.addHook("onClose", () => counts.stop());
  app.addHook("onSend", (_request, reply, _payload, done) => {
    reply.header("x-content-type-options", "nosniff");
    done();
  });
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: "not found" }));
  app.setErrorHandler((error: Error & { statusCode?: number }, _request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) logger.error({ err: error }, "update request failed");
    return reply.code(status).send({ error: status >= 500 ? "unavailable" : "bad request" });
  });

  app.get("/health/live", () => ({ status: "ok" }));
  app.get("/health/ready", async (_request, reply) => {
    try {
      await options.ping();
      return { status: "ok" };
    } catch {
      return reply.code(503).send({ status: "unavailable" });
    }
  });

  app.get("/manifest", async (request, reply) => {
    reply.headers(PROTOCOL_HEADERS);
    const headers = CheckHeadersSchema.safeParse(request.headers);
    if (!headers.success) {
      return reply.code(400).send({ error: "not an update check of protocol version 1" });
    }
    const release = await options.find(headers.data);
    // Nothing for it, or it runs the newest: 204 means that in protocol 1, and
    // unlike the directive that says the same it needs no signature.
    if (!release || release.id === headers.data["expo-current-update-id"]?.toLowerCase()) {
      counts.add("none");
      return reply.code(204).send();
    }
    counts.add(release.id);
    const { contentType, body } = multipart(release);
    return reply.type(contentType).send(body);
  });

  app.get<{ Params: { name: string } }>("/assets/:name", async (request, reply) => {
    const { name } = request.params;
    const file = /^[0-9a-f]{64}$/.test(name) ? await options.open(`assets/${name}`) : null;
    if (!file) return reply.code(404).send({ error: "not found" });
    counts.add("files");
    // Named by its content: it never changes.
    reply.header("cache-control", "public, max-age=31536000, immutable");
    reply.type(file.contentType);
    if (file.size !== null) reply.header("content-length", file.size);
    return reply.send(Readable.fromWeb(file.body));
  });

  return app;
}
