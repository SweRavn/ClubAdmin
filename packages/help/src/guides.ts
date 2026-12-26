// SPDX-License-Identifier: AGPL-3.0-only
// The guides of the help (P3.14), in the order they are shown. A page says
// in its front matter which guides it is in and where. Titles and
// introductions are in the message catalogues (`help.guides.<id>`).

import type { Permission } from "@laganda/shared";

/**
 * `permissions` decide whose guide it is on the start page, never a role's
 * name: whoever holds one of them, in the club or in a group. A guide
 * without any is for everyone.
 */
export const HELP_GUIDES = {
  member: { permissions: [] },
  young: { permissions: [] },
  leader: { permissions: ["activity.responses.read", "group.activities.manage"] },
  registrar: { permissions: ["club.members.manage", "club.join_requests.manage"] },
  treasurer: { permissions: ["club.accounting.manage", "club.fees.manage"] },
  board: { permissions: ["club.governing_documents.manage", "club.accounting.read"] },
  safeguarding: { permissions: ["club.safeguarding.handle"] },
  administrator: { permissions: ["club.settings.update", "club.roles.manage"] },
  start: { permissions: ["club.settings.update"] },
  // Whoever runs the installation (P3.26); no club can give the permission.
  operator: { permissions: ["ops.overview.read"] },
} as const satisfies Record<string, { permissions: readonly Permission[] }>;

export type HelpGuideId = keyof typeof HELP_GUIDES;
export const HELP_GUIDE_IDS = Object.keys(HELP_GUIDES) as HelpGuideId[];

export const isHelpGuide = (id: string): id is HelpGuideId => Object.hasOwn(HELP_GUIDES, id);

/** The reader's own guides first, otherwise in the usual order. */
export function ownGuidesFirst<G extends { permissions: readonly string[] }>(
  guides: readonly G[],
  held: ReadonlySet<string>,
): { own: G[]; others: G[] } {
  const own = guides.filter((g) => g.permissions.some((p) => held.has(p)));
  return { own, others: guides.filter((g) => !own.includes(g)) };
}
