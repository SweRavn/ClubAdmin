// SPDX-License-Identifier: AGPL-3.0-only
// Public interface of the activity-profiles module.
export { ActivityProfilesModule } from "./activity-profiles.module.ts";
export {
  ActivityProfilesService,
  type AppliedProfile,
  type ProfileChoice,
  toGroupProfile,
} from "./activity-profiles.service.ts";
