// SPDX-License-Identifier: AGPL-3.0-only
// The plugins bundled with this installation (P2.7, ADR 0051). The
// configuration's PLUGINS lists which of them are installed (empty: all);
// each club then enables the ones it wants: Sweden's LOK-stöd and Norway's
// samordnet rapportering, the basis of LAM (P2.7 part B); the background
// checks of Sweden and Norway (P2.8), on by default in their country; Swish
// Handel with the club's own agreement (P3.6); the news of
// Riksidrottsförbundet and Norges idrettsforbund, whose sites have no feed
// (P3.19; global sources, not enabled per club); the fake payment provider
// (P3.6) only outside production.

import type { Plugin } from "@clubadmin/plugin-api";
import { fakePayments } from "@clubadmin/plugin-fake-payments";
import { noBackgroundCheck } from "@clubadmin/plugin-no-background-check";
import { noLam } from "@clubadmin/plugin-no-lam";
import { noNifNews } from "@clubadmin/plugin-no-nif-news";
import { seBackgroundCheck } from "@clubadmin/plugin-se-background-check";
import { seLok } from "@clubadmin/plugin-se-lok";
import { seRfNews } from "@clubadmin/plugin-se-rf-news";
import { seSwish } from "@clubadmin/plugin-se-swish";

export const BUNDLED_PLUGINS: readonly Plugin[] = [
  seLok,
  noLam,
  seBackgroundCheck,
  noBackgroundCheck,
  seSwish,
  seRfNews,
  noNifNews,
];

/** The plugins of an installation: the fake payment provider never in production. */
export function bundledPlugins(production: boolean): readonly Plugin[] {
  return production ? BUNDLED_PLUGINS : [...BUNDLED_PLUGINS, fakePayments];
}
