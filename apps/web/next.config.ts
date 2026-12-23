// SPDX-License-Identifier: AGPL-3.0-only
import { loadEnvFiles } from "@laganda/server-kit/env";
import type { NextConfig } from "next";
import { PHASE_PRODUCTION_SERVER } from "next/constants.js";

import { SECURITY_HEADERS } from "./src/server/security-headers.ts";

// Development: the repository's .env.local (pnpm dev). In production the
// environment comes from the deployment.
loadEnvFiles();

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // Workspace packages are TypeScript source.
  transpilePackages: [
    "@laganda/shared",
    "@laganda/i18n",
    "@laganda/server-kit",
    "@laganda/ui",
    "@laganda/api-client",
  ],
  serverExternalPackages: ["ioredis"],
  typedRoutes: false,
  // Do not write an AGENTS.md into the app directory.
  agentRules: false,
  // forbidden() for API 403s (the forbidden page).
  experimental: { authInterrupts: true },
  headers() {
    return Promise.resolve([{ source: "/:path*", headers: [...SECURITY_HEADERS] }]);
  },
};

// next-intl's plugin only sets up the build. It also loads a compiler that
// unpacks native code to disk, which the production container's read-only
// file system refuses (S.3), so the production server starts without it.
export default async function nextConfig(phase: string): Promise<NextConfig> {
  if (phase === PHASE_PRODUCTION_SERVER) return config;
  const { default: createNextIntlPlugin } = await import("next-intl/plugin");
  return createNextIntlPlugin("./src/i18n/request.ts")(config);
}
