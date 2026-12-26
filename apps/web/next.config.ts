// SPDX-License-Identifier: AGPL-3.0-only
import { loadEnvFiles } from "@laganda/server-kit/env";
import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_SERVER } from "next/constants.js";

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
    "@laganda/help",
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
  // @laganda/ui is imported from its parts: from the index, every page loads
  // the menu and the club switcher again.
  experimental: { authInterrupts: true, optimizePackageImports: ["@laganda/ui"] },
  // A help page and the index as JSON beside the page itself (P3.14): one
  // address cannot be both a page and a file, so the files have a route of their own.
  rewrites() {
    return Promise.resolve([
      { source: "/help/:locale/:file.json", destination: "/help-files/:locale/:file" },
    ]);
  },
  headers() {
    return Promise.resolve([{ source: "/:path*", headers: [...SECURITY_HEADERS] }]);
  },
};

// next-intl's plugin only sets up the build. It also loads a compiler that
// unpacks native code to disk, which the production container's read-only
// file system refuses (S.3), so the production server starts without it.
export default async function nextConfig(phase: string): Promise<NextConfig> {
  if (phase === PHASE_PRODUCTION_SERVER) return config;
  // The help pages from their Markdown files (P3.14), so that `next dev` and
  // `next build` always have them. Texts with mistakes stop a build only.
  const { writeHelp } = await import("@laganda/help/write");
  const force = phase === PHASE_DEVELOPMENT_SERVER;
  const problems = writeHelp({ force });
  if (problems.length > 0) {
    if (!force) throw new Error(`Help texts:\n${problems.join("\n")}`);
    console.warn(problems.join("\n"));
  }
  const { default: createNextIntlPlugin } = await import("next-intl/plugin");
  return createNextIntlPlugin("./src/i18n/request.ts")(config);
}
