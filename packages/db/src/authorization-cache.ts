// SPDX-License-Identifier: AGPL-3.0-only
// Outbox handler that invalidates the authorization caches (ADR 0006,
// ADR 0022): relationship changes bump the version of every affected
// person's relationship set, protection and membership changes the version of
// the protected sets, picture changes a club's picture rules (P3.3). The API
// compares versions on every read, so a change is visible on the first
// request after the worker handled the event.
//
// group.parent.changed needs no invalidation: group hierarchies are read with
// each group resource, not cached in relationship sets.

import {
  type DomainEventType,
  pictureRulesVersionKey,
  PROTECTED_GLOBAL_VERSION_KEY,
  protectedVersionKey,
  relationshipVersionKey,
} from "@clubadmin/shared";
import { sql } from "drizzle-orm";

import type { Tx } from "./database.ts";
import type { OutboxEvent, OutboxHandler } from "./outbox.ts";

/** Increments version counters (Valkey INCR in the worker). Must be safe to repeat. */
export interface CacheVersions {
  bump(keys: readonly string[]): Promise<void>;
}

const TYPES = [
  "membership.changed",
  "role.changed",
  "role.updated",
  "administrator.suspended",
  "group.owner.changed",
  "guardianship.changed",
  "person.protection.changed",
  "person.merged",
  "club.pictures.changed",
] as const satisfies readonly DomainEventType[];

/** Active guardians of the people (their relationship sets include their wards' memberships). */
async function guardiansOf(tx: Tx, personIds: readonly string[]): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT DISTINCT guardian_person_id AS id FROM public.guardianships
    WHERE ward_person_id = ANY (ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(personIds)}::jsonb))::uuid[])
      AND status = 'active' AND valid_to IS NULL`);
  return rows.map((r) => r.id);
}

async function isGloballyProtected(tx: Tx, personId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ protected: boolean }>(
    sql`SELECT protected_identity AS protected FROM public.people WHERE id = ${personId}`,
  );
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

/** The version keys an event invalidates. */
export async function invalidatedKeys(event: OutboxEvent, tx: Tx): Promise<string[]> {
  const people = new Set<string>();
  const keys = new Set<string>();
  switch (event.type) {
    case "membership.changed": {
      const { clubId, personId } = event.payload as OutboxEvent<"membership.changed">["payload"];
      people.add(personId);
      for (const guardian of await guardiansOf(tx, [personId])) people.add(guardian);
      // A newly joined member may be protected through the global flag.
      keys.add(protectedVersionKey(clubId));
      break;
    }
    case "role.changed":
    case "group.owner.changed": {
      const { personId } = event.payload as OutboxEvent<"role.changed">["payload"];
      people.add(personId);
      break;
    }
    case "role.updated": {
      // A role's permissions changed: every holder's set (and their
      // guardians', whose sets carry their wards' group roles).
      const { clubId, roleId } = event.payload as OutboxEvent<"role.updated">["payload"];
      const holders = await holdersOfRole(tx, clubId, roleId);
      for (const personId of holders) people.add(personId);
      for (const guardian of await guardiansOf(tx, holders)) people.add(guardian);
      break;
    }
    case "administrator.suspended": {
      // P1.15 A3: the target's roles ended in the database (not through the
      // roles service): their set and their guardians' sets.
      const { personId } = event.payload as OutboxEvent<"administrator.suspended">["payload"];
      people.add(personId);
      for (const guardian of await guardiansOf(tx, [personId])) people.add(guardian);
      break;
    }
    case "guardianship.changed": {
      const { guardianPersonId, wardPersonId } =
        event.payload as OutboxEvent<"guardianship.changed">["payload"];
      people.add(guardianPersonId).add(wardPersonId);
      // Protected sets include protected guardians of members.
      if (await isGloballyProtected(tx, guardianPersonId)) keys.add(PROTECTED_GLOBAL_VERSION_KEY);
      break;
    }
    case "person.protection.changed": {
      const { clubId } = event.payload as OutboxEvent<"person.protection.changed">["payload"];
      keys.add(clubId ? protectedVersionKey(clubId) : PROTECTED_GLOBAL_VERSION_KEY);
      break;
    }
    case "person.merged": {
      const { keptPersonId, mergedPersonId } =
        event.payload as OutboxEvent<"person.merged">["payload"];
      people.add(keptPersonId).add(mergedPersonId);
      for (const guardian of await guardiansOf(tx, [keptPersonId, mergedPersonId]))
        people.add(guardian);
      // Memberships moved between people, possibly in several clubs.
      keys.add(PROTECTED_GLOBAL_VERSION_KEY);
      break;
    }
    case "club.pictures.changed": {
      // P3.3 (ADR 0061): the club's picture rules (its own pictures, hidden ones, the setting).
      const { clubId } = event.payload as OutboxEvent<"club.pictures.changed">["payload"];
      keys.add(pictureRulesVersionKey(clubId));
      break;
    }
    default:
      break;
  }
  for (const personId of people) keys.add(relationshipVersionKey(personId));
  return [...keys];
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
