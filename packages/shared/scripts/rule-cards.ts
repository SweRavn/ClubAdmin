// SPDX-License-Identifier: AGPL-3.0-only
// The rule cards (P3.24, ADR 0073 decision 7) nobody has compared with their
// source for a year: `pnpm rules:check`, nightly in CI. Read the source,
// correct the card and the form if it has changed, and set `checkedOn`.
import { staleRuleCards } from "../src/matches/index.ts";

const today = new Date().toISOString().slice(0, 10);
const stale = staleRuleCards(today);
for (const card of stale) {
  console.log(
    `packages/shared/src/matches/rules/${card.format}.json: checked ${card.checkedOn}, ${card.source} ${card.version}, ${card.url}`,
  );
}
console.log(stale.length === 0 ? "Every rule card has been checked within a year." : "");
process.exitCode = stale.length === 0 ? 0 : 1;
