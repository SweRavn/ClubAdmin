// SPDX-License-Identifier: AGPL-3.0-only
// Loaded with `node --import ./dist/instrumentation.js` before main.js.
import { loadEnvFiles } from "@laganda/server-kit";
import { startTelemetry } from "@laganda/server-kit/telemetry";

loadEnvFiles();
await startTelemetry({ serviceName: "laganda-worker" });
