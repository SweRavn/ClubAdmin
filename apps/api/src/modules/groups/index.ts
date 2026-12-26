// SPDX-License-Identifier: AGPL-3.0-only
// Public interface of the groups module.
export { type GroupPartRow, GroupPartsService } from "./group-parts.service.ts";
export type {
  ClubGroupCountsRow,
  DecisionRow,
  OpenGroupRow,
  OwnerListRow,
  WaitlistEntry,
} from "./group-waitlist.ts";
export { toGroupResponse } from "./groups.controller.ts";
export { GroupsModule } from "./groups.module.ts";
export {
  GROUPS_MARK_SOURCE,
  GROUPS_PUBLIC_CONTENT,
  LEADERS_PUBLIC_CONTENT,
  type PublicGroupRow,
  type PublicPageGroupRow,
  publicPageGroups,
  PublicRoleRowSchema,
  publicSquadCounts,
  SQUAD_PUBLIC_CONTENT,
} from "./groups.public.ts";
export { GROUP_PERSON_REFERENCES } from "./groups.references.ts";
export {
  type Group,
  GroupsService,
  type GroupWithSport,
  type OwnerChangeAllowedBy,
  type Season,
} from "./groups.service.ts";
