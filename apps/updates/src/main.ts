// SPDX-License-Identifier: AGPL-3.0-only
import { createDatabase } from "@laganda/db";
import { createLogger, loadEnvFiles, onShutdown } from "@laganda/server-kit";
import { ObjectStorage } from "@laganda/server-kit/object-storage";

import { loadUpdatesConfig } from "./config.ts";
import { releaseFinder } from "./releases.ts";
import { createUpdatesServer } from "./server.ts";

loadEnvFiles();
const config = loadUpdatesConfig();
const logger = createLogger({ service: "laganda-updates", level: config.logLevel });
const db = createDatabase({
  url: config.databaseUrl,
  max: 4,
  applicationName: "laganda-updates",
  statementTimeoutMs: 3_000,
  readOnly: true,
});
const storage = new ObjectStorage(config.storage);
const app = createUpdatesServer({
  logger,
  find: releaseFinder(db),
  open: (key) => storage.openObject(key),
  ping: () => db.ping(),
});
await app.listen({ host: config.host, port: config.port });
logger.info({ port: config.port }, "update server listening");

onShutdown(logger, async () => {
  await app.close();
  await db.close();
});
