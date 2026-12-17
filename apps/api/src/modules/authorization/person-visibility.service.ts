// SPDX-License-Identifier: AGPL-3.0-only
// PersonVisibility (ADR 0022): for a viewer and people in a club context,
// whether each person is shown in full, shown with the protected icon, or not
// shown at all. Computed in bulk from the viewer's relationship set and the
// club's cached protected set; at most one query (groups of protected people)
// when the viewer owns or leads groups.
//
// A protected person is visible to themselves, their guardians and wards,
// the club's managers and registrars, and owners (incl. parent groups) and
// leaders of groups they belong to. Hidden for everyone else.
//
// Pictures (P3.3, ADR 0061) are shown to whoever sees the person: the club's
// own picture, else the common one unless a leader took it away in the club.
// Where the club keeps children's pictures from other members, a child's
// picture is shown to the child, their family, the club's registrars and
// managers and the leaders of the child's groups (the same query as above).

import { getCountryPack, isSupportedCountry } from "@clubadmin/country-packs";
import type { Database } from "@clubadmin/db";
import { yearsOld } from "@clubadmin/shared";

import {
  loadGroupsOfPeople,
  loadPictureRules,
  loadProtectedSet,
} from "./authorization.repository.ts";
import type { AuthorizationCache, PictureRules } from "./authorization-cache.ts";
import type { GroupResource } from "./policy.ts";
import type { Actor } from "./relationship-set.ts";
import type { RequestAuthorization } from "./request-authorization.ts";

export type Visibility = "full" | "protected_visible" | "hidden";

export interface ResolveOptions {
  /**
   * Global protected flags of people whose rows the caller holds (people
   * outside the club's reach, e.g. a guardian who is not a member, are not in
   * the club's protected set).
   */
  flags?: ReadonlyMap<string, boolean>;
  /**
   * The people are members of this group (a roster): owners and leaders of
   * the group see its protected members without another query.
   */
  group?: GroupResource;
  /**
   * People the caller sees even when protected, for a reason the caller
   * checked (a car's driver sees its passengers, P2.5).
   */
  alsoVisible?: ReadonlySet<string>;
}

const JOB = "authorization:visibility";
/** The adult age where the club's country has no pack. */
const DEFAULT_ADULT_AGE = 18;

/** What the picture rules need of a shown person. */
export interface PicturedPerson {
  id: string;
  /** The common picture (people.picture_id). */
  pictureId?: string | null | undefined;
  birthDate?: string | null | undefined;
}

export class PersonVisibility {
  private readonly db: Database;
  private readonly cache: AuthorizationCache;

  constructor(db: Database, cache: AuthorizationCache) {
    this.db = db;
    this.cache = cache;
  }

  /** People with protected identity in the club (cached; once per request). */
  protectedSet(authorization: RequestAuthorization, clubId: string): Promise<ReadonlySet<string>> {
    let set = authorization.protectedSets.get(clubId);
    if (!set) {
      set = this.cache
        .protectedSet(clubId, () =>
          this.db.withSystem(JOB, { clubId }, (tx) => loadProtectedSet(tx, clubId)),
        )
        .then((ids) => new Set(ids));
      authorization.protectedSets.set(clubId, set);
    }
    return set;
  }

  /**
   * May the viewer see every protected member of this group (and so the
   * whole roster)? Holders of `club.people.protected` (P1.15: club managers
   * always, registrars by default), owners, and holders of
   * `group.people.details` in the group (its leaders).
   */
  privilegedForGroup(viewer: Actor, group: GroupResource): boolean {
    return (
      viewer.holds("club.people.protected", group.clubId) ||
      viewer.ownsGroup(group) ||
      viewer.holds("group.people.details", group)
    );
  }

  async resolve(
    authorization: RequestAuthorization,
    clubId: string | null,
    personIds: readonly string[],
    options: ResolveOptions = {},
  ): Promise<Map<string, Visibility>> {
    const viewer = authorization.actor;
    const protectedIds = clubId ? await this.protectedSet(authorization, clubId) : new Set();
    const result = new Map<string, Visibility>();
    const undecided: string[] = [];
    for (const id of personIds) {
      if (!protectedIds.has(id) && options.flags?.get(id) !== true) {
        result.set(id, "full");
      } else if (this.isFamily(viewer, id) || options.alsoVisible?.has(id)) {
        result.set(id, "protected_visible");
      } else if (!clubId) {
        result.set(id, "hidden");
      } else if (viewer.holds("club.people.protected", clubId)) {
        result.set(id, "protected_visible");
      } else if (options.group && this.privilegedForGroup(viewer, options.group)) {
        result.set(id, "protected_visible");
      } else {
        undecided.push(id);
      }
    }
    if (undecided.length === 0) return result;

    // Owners and leaders see protected members of their groups.
    const leads =
      clubId !== null &&
      (viewer.relationships.ownedGroups.some((o) => o.clubId === clubId) ||
        viewer.holdsInAnyGroup("group.people.details", clubId));
    const visible = new Set<string>();
    if (leads && clubId) {
      const groups = await this.db.withSystem(JOB, { clubId }, (tx) =>
        loadGroupsOfPeople(tx, clubId, undecided),
      );
      for (const g of groups) {
        const group = {
          clubId,
          groupId: g.groupId,
          ancestorIds: g.ancestorIds,
          leadingAncestorIds: g.leadingAncestorIds,
        };
        if (viewer.ownsGroup(group) || viewer.holds("group.people.details", group)) {
          visible.add(g.personId);
        }
      }
    }
    for (const id of undecided) result.set(id, visible.has(id) ? "protected_visible" : "hidden");
    return result;
  }

  /** A club's picture rules (cached; once per request). */
  pictureRules(authorization: RequestAuthorization, clubId: string): Promise<PictureRules> {
    authorization.pictureRules ??= new Map();
    let rules = authorization.pictureRules.get(clubId);
    if (!rules) {
      rules = this.cache.pictureRules(clubId, async () => {
        const loaded = await this.db.withSystem(JOB, { clubId }, (tx) =>
          loadPictureRules(tx, clubId),
        );
        const pack = isSupportedCountry(loaded.country) ? getCountryPack(loaded.country) : null;
        return {
          hideMinors: loaded.hideMinors,
          adultAge: pack?.ageRules.adultAge ?? DEFAULT_ADULT_AGE,
          clubPictures: Object.fromEntries(
            loaded.rows.flatMap((r) => (r.pictureId ? [[r.personId, r.pictureId]] : [])),
          ),
          hidden: Object.fromEntries(
            loaded.rows.flatMap((r) =>
              r.hiddenPictureId ? [[r.personId, r.hiddenPictureId]] : [],
            ),
          ),
        };
      });
      authorization.pictureRules.set(clubId, rules);
    }
    return rules;
  }

  /**
   * The picture shown of each person (P3.3, ADR 0061), for people the viewer
   * sees: the club's own, else the common one unless taken away in the club;
   * a child's only to those named above where the club keeps them from
   * other members. Outside a club, the common picture.
   */
  async pictures(
    authorization: RequestAuthorization,
    clubId: string | null,
    people: readonly PicturedPerson[],
    options: Pick<ResolveOptions, "group"> & { today?: string } = {},
  ): Promise<Map<string, string | null>> {
    const result = new Map<string, string | null>();
    if (!clubId) {
      for (const p of people) result.set(p.id, p.pictureId ?? null);
      return result;
    }
    const rules = await this.pictureRules(authorization, clubId);
    const viewer = authorization.actor;
    const today = options.today ?? new Date().toISOString().slice(0, 10);
    const children: string[] = [];
    for (const p of people) {
      const common = p.pictureId && rules.hidden[p.id] !== p.pictureId ? p.pictureId : null;
      const picture = rules.clubPictures[p.id] ?? common;
      result.set(p.id, picture);
      if (
        picture &&
        rules.hideMinors &&
        p.birthDate &&
        yearsOld(p.birthDate, today) < rules.adultAge &&
        !this.isFamily(viewer, p.id) &&
        !viewer.holds("club.members.read", clubId) &&
        !viewer.holds("club.people.protected", clubId) &&
        !(options.group && this.privilegedForGroup(viewer, options.group))
      ) {
        children.push(p.id);
      }
    }
    if (children.length === 0) return result;
    // The leaders of the children's groups see their pictures.
    const leads =
      viewer.relationships.ownedGroups.some((o) => o.clubId === clubId) ||
      viewer.holdsInAnyGroup("group.people.details", clubId);
    const visible = new Set<string>();
    if (leads) {
      const groups = await this.db.withSystem(JOB, { clubId }, (tx) =>
        loadGroupsOfPeople(tx, clubId, children),
      );
      for (const g of groups) {
        const group = {
          clubId,
          groupId: g.groupId,
          ancestorIds: g.ancestorIds,
          leadingAncestorIds: g.leadingAncestorIds,
        };
        if (viewer.ownsGroup(group) || viewer.holds("group.people.details", group)) {
          visible.add(g.personId);
        }
      }
    }
    for (const id of children) if (!visible.has(id)) result.set(id, null);
    return result;
  }

  /** The viewer themselves, their ward (guardian of the person) or their guardian. */
  private isFamily(viewer: Actor, personId: string): boolean {
    return (
      viewer.isSelf(personId) ||
      viewer.isGuardianOf(personId) ||
      viewer.relationships.guardians.some((g) => g.personId === personId)
    );
  }
}
