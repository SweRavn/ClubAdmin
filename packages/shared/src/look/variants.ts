// SPDX-License-Identifier: AGPL-3.0-only
// Which ready-made variant a club has until it chooses (ADR 0092, decision 2).

import type { ProfileFamily } from "../profiles/profile.ts";
import type { LookVariant } from "./drawings.ts";

const VARIANT_OF_FAMILY: Readonly<Record<ProfileFamily, LookVariant>> = {
  general: "general",
  sport: "sport",
  music: "music",
  scouting: "scouting",
};

/**
 * The variant of a club whose groups usually have a profile of this family
 * (the club's own choice, or its type's when the club was made). Without a
 * profile, or with a family that this version does not know: the product's own.
 */
export const variantOfFamily = (family: string | null | undefined): LookVariant =>
  family && Object.hasOwn(VARIANT_OF_FAMILY, family)
    ? VARIANT_OF_FAMILY[family as ProfileFamily]
    : "general";
