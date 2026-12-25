// SPDX-License-Identifier: AGPL-3.0-only
// What the public pages show (P3.11, ADR 0077, decision 1): the providers of
// the modules that own the data. A new item is a provider here, an entry in
// PUBLIC_ITEMS and a function in the database.

import { sql, type Tx } from "@laganda/db";
import { PUBLIC_THEMES, type PublicMarkItem, z } from "@laganda/shared";

import type {
  PublicContentProvider,
  PublicContentScope,
  PublicMarkSource,
} from "../../platform/domain/public-content.ts";
import { TRAINING_TIMES_PUBLIC_CONTENT, UPCOMING_PUBLIC_CONTENT } from "../activities/index.ts";
import { DOCUMENTS_PUBLIC_CONTENT } from "../documents/index.ts";
import { EVENTS_MARK_SOURCE, EVENTS_PUBLIC_CONTENT } from "../events/index.ts";
import {
  GROUPS_MARK_SOURCE,
  GROUPS_PUBLIC_CONTENT,
  LEADERS_PUBLIC_CONTENT,
  SQUAD_PUBLIC_CONTENT,
} from "../groups/index.ts";
import { RESULTS_MARK_SOURCE, RESULTS_PUBLIC_CONTENT } from "../matches/index.ts";

export interface PublicContactRow {
  label: string | null;
  roleKey: string | null;
  roleNames: Record<string, string> | null;
  email: string | null;
  phone: string | null;
  people: unknown[];
}
/** This module's own: roles and functions with a function address, and who holds them. */
const CONTACTS_PUBLIC_CONTENT: PublicContentProvider<PublicContactRow[]> = {
  item: "contacts",
  select: (scope) => sql`app.public_contacts(${scope.clubId}::uuid, ${scope.groupSlug}::text)`,
  schema: z.array(
    z
      .object({
        label: z.string().nullable(),
        roleKey: z.string().nullable(),
        roleNames: z.record(z.string(), z.string()).nullable(),
        email: z.string().nullable(),
        phone: z.string().nullable(),
        people: z.array(z.unknown()),
      })
      .strict(),
  ),
};

export const PUBLIC_CONTENT = {
  groups: GROUPS_PUBLIC_CONTENT,
  leaders: LEADERS_PUBLIC_CONTENT,
  squad: SQUAD_PUBLIC_CONTENT,
  results: RESULTS_PUBLIC_CONTENT,
  upcoming: UPCOMING_PUBLIC_CONTENT,
  trainingTimes: TRAINING_TIMES_PUBLIC_CONTENT,
  events: EVENTS_PUBLIC_CONTENT,
  documents: DOCUMENTS_PUBLIC_CONTENT,
  contacts: CONTACTS_PUBLIC_CONTENT,
} as const;
type Contents = typeof PUBLIC_CONTENT;
export type PublicContentName = keyof Contents;
type ValueOf<K extends PublicContentName> =
  Contents[K] extends PublicContentProvider<infer T> ? T : never;

/** Where a thing with its own mark comes from. */
export const PUBLIC_MARK_SOURCES: Readonly<Record<PublicMarkItem, PublicMarkSource>> = {
  groups: GROUPS_MARK_SOURCE,
  events: EVENTS_MARK_SOURCE,
  results: RESULTS_MARK_SOURCE,
};

/** The items a page shows, in one statement whatever their number. */
export async function readContent<K extends PublicContentName>(
  tx: Tx,
  wanted: Record<K, PublicContentScope>,
): Promise<{ [P in K]: ValueOf<P> }> {
  const names = Object.keys(wanted) as K[];
  if (names.length === 0) return {} as { [P in K]: ValueOf<P> };
  const { rows } = await tx.execute<Record<string, unknown>>(
    sql`SELECT ${sql.join(
      names.map(
        (name) => sql`${PUBLIC_CONTENT[name].select(wanted[name])} AS ${sql.identifier(name)}`,
      ),
      sql`, `,
    )}`,
  );
  const row = rows[0]!;
  return Object.fromEntries(
    names.map((name) => [name, PUBLIC_CONTENT[name].schema.parse(row[name])]),
  ) as { [P in K]: ValueOf<P> };
}

/** The page itself (app.public_site). */
export const PublicSiteRowSchema = z
  .object({
    clubId: z.uuid(),
    name: z.string(),
    shortName: z.string().nullable(),
    slug: z.string(),
    locale: z.string(),
    country: z.string(),
    timeZone: z.string(),
    theme: z.enum(PUBLIC_THEMES),
    primaryColour: z.string(),
    accentColour: z.string().nullable(),
    about: z.string().nullable(),
    blocks: z.array(z.object({ key: z.string(), shown: z.boolean() })),
    indexed: z.boolean(),
    logo: z.object({ id: z.uuid(), width: z.number(), height: z.number() }).strict().nullable(),
  })
  .strict();
export type PublicSiteRow = z.infer<typeof PublicSiteRowSchema>;

const siteOf = (value: unknown): PublicSiteRow | null =>
  value ? PublicSiteRowSchema.parse(value) : null;

/** The page of an address: null when there is none, it is off or the club is closed. */
export async function siteOfSlug(tx: Tx, slug: string): Promise<PublicSiteRow | null> {
  const { rows } = await tx.execute<{ site: unknown }>(sql`
    SELECT app.public_site(c) AS site FROM app.public_club(${slug}) c`);
  return siteOf(rows[0]?.site);
}

/** The page of the transaction's own club, also while it is off (the preview). */
export async function siteOfClub(tx: Tx, clubId: string): Promise<PublicSiteRow | null> {
  const { rows } = await tx.execute<{ site: unknown }>(
    sql`SELECT app.public_site(${clubId}) AS site`,
  );
  return siteOf(rows[0]?.site);
}
