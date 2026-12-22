// SPDX-License-Identifier: AGPL-3.0-only
// Integration tests against the local services (pnpm dev:services).
import { defineConfig } from "vitest/config";

/**
 * Run with `--mode alone` after every other integration test (turbo.json):
 * the audit stream waits for transactions in the whole cluster, and the API's
 * tests fill their databases in transactions that take minutes.
 */
const ALONE = ["src/tasks/audit-stream.integration.test.ts"];

export default defineConfig(({ mode }) => ({
  test: {
    ...(mode === "alone"
      ? { include: ALONE }
      : { include: ["src/**/*.integration.test.ts"], exclude: ["**/node_modules/**", ...ALONE] }),
    environment: "node",
    globalSetup: ["@clubadmin/db/testing/global-setup"],
    passWithNoTests: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
}));
