// SPDX-License-Identifier: AGPL-3.0-only
// Outbox handler that invalidates the authorization caches (ADR 0006,
// ADR 0022): relationship changes bump the version of every affected
// person's relationship set, protection and membership changes the version of
// the protected sets, picture changes a club's picture rules (P3.3). The API
// compares versions on every read, so a change is visible on the first
// request after the worker handled the event.
//
// group.parent.changed needs no invalidation: group hierarchies are read with
// each group resource, not cached in relationship sets. It does change what the
// club's public page shows (P3.11), whose answers have a version per club here.

import {
  type DomainEventType,
  pictureRulesVersionKey,
  PROTECTED_GLOBAL_VERSION_KEY,
  protectedVersionKey,
  publicSiteVersionKey,
  relationshipVersionKey,
} from "@laganda/shared";
import { sql } from "drizzle-orm";

import type { CommitHook, PublishedEvent, Tx } from "./database.ts";
import type { OutboxEvent, OutboxHandler } from "./outbox.ts";

/** Increments version counters (Valkey INCR in the worker). Must be safe to repeat. */
export interface CacheVersions {
  bump(keys: readonly string[]): Promise<void>;
}

const AUTHORIZATION_TYPES = [
  "membership.changed",
  "role.changed",
  "role.updated",
  "administrator.suspended",
  "group.owner.changed",
  "guardianship.changed",
  "person.protection.changed",
  "person.merged",
  "club.pictures.changed",
  "platform.operator.changed",
] as const satisfies readonly DomainEventType[];

/**
 * What a club's public page shows (P3.11, ADR 0077) follows from people's
 * consents, protection and place in the club and from what the club keeps:
 * its cached answers go with any of these. A change of something else (a
 * group's name) is seen when they expire, within a minute.
 */
const PUBLIC_PAGE_TYPES = [
  "club.public_site.changed",
  "consent.changed",
  "membership.changed",
  "role.changed",
  "role.updated",
  "administrator.suspended",
  "group.owner.changed",
  "group.parent.changed",
  "person.protection.changed",
  "activity.changed",
  "event.changed",
  "document.published",
  "documents.deleted",
  "club.entitlements.changed",
  "club.privacy_policy.published",
] as const satisfies readonly DomainEventType[];

const TYPES: readonly DomainEventType[] = [
  ...new Set<DomainEventType>([...AUTHORIZATION_TYPES, ...PUBLIC_PAGE_TYPES]),
];

/** Active guardians of the people (their relationship sets include their wards' memberships). */
async function guardiansOf(tx: Tx, personIds: readonly string[]): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT DISTINCT guardian_person_id AS id FROM public.guardianships
    WHERE ward_person_id = ANY (ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(personIds)}::jsonb))::uuid[])
      AND status = 'active' AND valid_to IS NULL`);
  return rows.map((r) => r.id);
}

async function anyGloballyProtected(tx: Tx, personIds: readonly string[]): Promise<boolean> {
  if (personIds.length === 0) return false;
  const { rows } = await tx.execute<{ protected: boolean }>(sql`
    SELECT EXISTS (SELECT 1 FROM public.people
      WHERE id = ANY (ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(personIds)}::jsonb))::uuid[])
        AND protected_identity) AS protected`);
  return rows[0]?.protected === true;
}

/**
 * Everyone holding a role now (P1.15 A2): its club assignments and group
 * memberships, read in the role's club by the role indexes.
 */
async function holdersOfRole(tx: Tx, clubId: string, roleId: string): Promise<string[]> {
  await tx.execute(sql`SELECT set_config('app.club_id', ${clubId}, true)`);
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT person_id AS id FROM public.club_role_assignments
    WHERE club_id = ${clubId} AND role_id = ${roleId} AND valid_to IS NULL
    UNION
    SELECT person_id FROM public.group_memberships
    WHERE club_id = ${clubId} AND role_id = ${roleId} AND valid_to IS NULL`);
  return rows.map((r) => r.id);
}

/** Whether an event changes what the authorization caches hold. */
export const invalidatesAuthorization = (type: DomainEventType): boolean => TYPES.includes(type);

type Payload<T extends DomainEventType> = OutboxEvent<T>["payload"];

/**
 * The version keys that events invalidate, with a fixed number of queries
 * whatever their number (a member import publishes thousands): one for the
 * guardians of everyone affected, one for protected guardians, one per
 * changed role.
 */
export async function invalidatedKeysOf(
  events: readonly PublishedEvent[],
  tx: Tx,
): Promise<string[]> {
  const people = new Set<string>();
  /** People whose guardians' sets change with theirs. */
  const withGuardians = new Set<string>();
  const newGuardians: string[] = [];
  const keys = new Set<string>();
  for (const event of events) {
    if ((PUBLIC_PAGE_TYPES as readonly DomainEventType[]).includes(event.type)) {
      const { clubId } = event.payload as { clubId?: string };
      if (clubId) keys.add(publicSiteVersionKey(clubId));
    }
    switch (event.type) {
      case "membership.changed": {
        const { clubId, personId } = event.payload as Payload<"membership.changed">;
        people.add(personId);
        withGuardians.add(personId);
        // A newly joined member may be protected through the global flag.
        keys.add(protectedVersionKey(clubId));
        break;
      }
      case "role.changed":
      case "group.owner.changed": {
        const { personId } = event.payload as Payload<"role.changed">;
        people.add(personId);
        break;
      }
      case "role.updated": {
        // A role's permissions changed: every holder's set (and their
        // guardians', whose sets carry their wards' group roles).
        const { clubId, roleId } = event.payload as Payload<"role.updated">;
        for (const personId of await holdersOfRole(tx, clubId, roleId)) {
          people.add(personId);
          withGuardians.add(personId);
        }
        break;
      }
      case "platform.operator.changed": {
        people.add((event.payload as Payload<"platform.operator.changed">).personId);
        break;
      }
      case "administrator.suspended": {
        // P1.15 A3: the target's roles ended in the database (not through the
        // roles service): their set and their guardians' sets.
        const { personId } = event.payload as Payload<"administrator.suspended">;
        people.add(personId);
        withGuardians.add(personId);
        break;
      }
      case "guardianship.changed": {
        const { guardianPersonId, wardPersonId } = event.payload as Payload<"guardianship.changed">;
        people.add(guardianPersonId).add(wardPersonId);
        // Protected sets include protected guardians of members.
        newGuardians.push(guardianPersonId);
        break;
      }
      case "person.protection.changed": {
        const { clubId } = event.payload as Payload<"person.protection.changed">;
        keys.add(clubId ? protectedVersionKey(clubId) : PROTECTED_GLOBAL_VERSION_KEY);
        break;
      }
      case "person.merged": {
        const { keptPersonId, mergedPersonId } = event.payload as Payload<"person.merged">;
        people.add(keptPersonId).add(mergedPersonId);
        withGuardians.add(keptPersonId).add(mergedPersonId);
        // Memberships moved between people, possibly in several clubs.
        keys.add(PROTECTED_GLOBAL_VERSION_KEY);
        break;
      }
      case "club.pictures.changed": {
        // P3.3 (ADR 0061): the club's picture rules (its own pictures, hidden ones, the setting).
        const { clubId } = event.payload as Payload<"club.pictures.changed">;
        keys.add(pictureRulesVersionKey(clubId));
        break;
      }
      default:
        break;
    }
  }
  if (withGuardians.size > 0) {
    for (const guardian of await guardiansOf(tx, [...withGuardians])) people.add(guardian);
  }
  if (await anyGloballyProtected(tx, newGuardians)) keys.add(PROTECTED_GLOBAL_VERSION_KEY);
  for (const personId of people) keys.add(relationshipVersionKey(personId));
  return [...keys];
}

/** The version keys an event invalidates. */
export function invalidatedKeys(event: OutboxEvent, tx: Tx): Promise<string[]> {
  return invalidatedKeysOf([event], tx);
}

/**
 * The API's commit hook (#8): bumps the versions a transaction's events
 * invalidate right after it committed, so the change counts on the next
 * request, on every API instance (the caches and versions live in Valkey).
 * The keys are read in the transaction, under its row-level security; the
 * worker's handler bumps them again from the event, also those of people the
 * actor cannot see (guardians), and stays the guarantee.
 */
export function invalidateOnCommit(versions: CacheVersions): CommitHook {
  return async (events, tx) => {
    const relevant = events.filter((e) => invalidatesAuthorization(e.type));
    if (relevant.length === 0) return undefined;
    const keys = await invalidatedKeysOf(relevant, tx);
    return keys.length > 0 ? () => versions.bump(keys) : undefined;
  };
}

export function authorizationCacheHandler(versions: CacheVersions): OutboxHandler {
  return {
    name: "authorization-cache",
    types: TYPES,
    async handle(event, tx) {
      const keys = await invalidatedKeys(event, tx);
      if (keys.length > 0) await versions.bump(keys);
    },
  };
}
