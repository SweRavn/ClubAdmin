// SPDX-License-Identifier: AGPL-3.0-only
// A plugin is its manifest and the capabilities it implements. Every method
// takes and returns JSON and is asynchronous, so the same plugin can later
// run out of process behind HTTP (ADR 0051 decision 2).

import type { BackgroundChecks } from "./checks.ts";
import type { GrantReporting } from "./grants.ts";
import { type Manifest, type ManifestInput, ManifestSchema } from "./manifest.ts";
import { newsSourceProblems, type NewsSources } from "./news.ts";
import type { Payments } from "./payments.ts";

export interface Plugin {
  manifest: Manifest;
  grantReporting?: GrantReporting;
  backgroundChecks?: BackgroundChecks;
  payments?: Payments;
  /** 1.2.0 (P3.19): a site's news, global sources fetched once for all clubs. */
  newsSources?: NewsSources;
}

/** Declares a plugin; the manifest is parsed here, so defaults are filled and mistakes found at start. */
export function definePlugin(plugin: {
  manifest: ManifestInput;
  grantReporting?: GrantReporting;
  backgroundChecks?: BackgroundChecks;
  payments?: Payments;
  newsSources?: NewsSources;
}): Plugin {
  return { ...plugin, manifest: ManifestSchema.parse(plugin.manifest) };
}

/** Problems with how a plugin's capabilities match its manifest (empty: fine). */
export function capabilityProblems(plugin: Plugin): string[] {
  const problems: string[] = [];
  const declared = new Set(plugin.manifest.capabilities);
  if (declared.has("grant-reporting") !== Boolean(plugin.grantReporting)) {
    problems.push("grant-reporting is declared but not implemented, or the other way round");
  }
  if (declared.has("background-checks") !== Boolean(plugin.backgroundChecks)) {
    problems.push("background-checks is declared but not implemented, or the other way round");
  }
  if (declared.has("payments") !== Boolean(plugin.payments)) {
    problems.push("payments is declared but not implemented, or the other way round");
  }
  if (declared.has("news-source") !== Boolean(plugin.newsSources)) {
    problems.push("news-source is declared but not implemented, or the other way round");
  }
  if (plugin.newsSources) {
    problems.push(...newsSourceProblems(plugin.newsSources.sources, plugin.manifest.network));
  }
  return problems;
}
