// SPDX-License-Identifier: AGPL-3.0-only
// What crawlers are asked (P3.11, ADR 0077, decision 22). The public pages
// are not closed here: a crawler that may not fetch a page never sees that
// it must not index it. Known collectors of training data are asked to stay
// away; that is a request, not a protection.
import type { MetadataRoute } from "next";

const COLLECTORS = [
  "AI2Bot",
  "Amazonbot",
  "Applebot-Extended",
  "Bytespider",
  "CCBot",
  "ClaudeBot",
  "cohere-ai",
  "Diffbot",
  "FacebookBot",
  "Google-Extended",
  "GPTBot",
  "ImagesiftBot",
  "meta-externalagent",
  "omgili",
  "Timpibot",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: COLLECTORS, disallow: "/" },
      { userAgent: "*", disallow: ["/api/", "/actions/", "/auth/"] },
    ],
  };
}
