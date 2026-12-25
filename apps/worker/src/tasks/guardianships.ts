// SPDX-License-Identifier: AGPL-3.0-only
// Age transitions of wards (domain-model.md, P1.3), daily:
// - at the adult age, guardianships are flagged, never ended automatically:
//   the young person decides which guardian access continues. Each flag is
//   audited and publishes an event (email to the young person, or to the
//   guardians when the young person has no login);
// - at the own-login age, each full guardian of a ward without a login is
//   told once that "Give own login" is now possible.
//
// The ages come from the country packs of the ward's clubs (the strictest
// when several; the deployment's default country without clubs, issue #6).

import { COUNTRY_PACKS, getCountryPack } from "@laganda/country-packs";
import { audit, type Database, outbox, sql } from "@laganda/db";
import type { Task } from "graphile-worker";

/** The country packs' ages as a SQL VALUES list (country, adult_age, own_age). */
function packs() {
  return sql.join(
    Object.entries(COUNTRY_PACKS).map(
      ([country, pack]) =>
        sql`(${country}::text, ${pack.ageRules.adultAge}::int, ${pack.ageRules.ownAccountMinAge}::int)`,
    ),
    sql`, `,
  );
}

/** A ward's age rule from their clubs' packs (club_memberships system_read, migration 0009). */
const wardAge = (column: "adult_age" | "own_age", fallback: number) => sql`
  coalesce((
    SELECT max(pk.${sql.raw(column)}) FROM public.club_memberships m
    JOIN public.clubs c ON c.id = m.club_id
    JOIN packs pk ON pk.country = c.country
    WHERE m.person_id = p.id AND m.valid_to IS NULL
  ), ${fallback}::int)`;

// The lowest and highest age of any pack. A plain comparison with the birth date
// first leaves out nearly every ward, whose clubs then need not be looked up.
const ages = (rule: "adultAge" | "ownAccountMinAge") =>
  Object.values(COUNTRY_PACKS).map((pack) => pack.ageRules[rule]);
const LOWEST_ADULT_AGE = Math.min(...ages("adultAge"));
const LOWEST_OWN_AGE = Math.min(...ages("ownAccountMinAge"));
const HIGHEST_OWN_AGE = Math.max(...ages("ownAccountMinAge"));

export interface AgeOptions {
  /** DEFAULT_COUNTRY: the rules for wards without clubs. */
  defaultCountry: string;
  /** For tests: the day the job runs (ISO date). */
  today?: string;
}

export async function flagAdultWards(db: Database, options: AgeOptions): Promise<number> {
  const fallback = getCountryPack(options.defaultCountry).ageRules.adultAge;
  return db.withSystem("guardianships:flag_adult_wards", {}, async (tx) => {
    const today = sql`coalesce(${options.today ?? null}::date, current_date)`;
    const { rows } = await tx.execute<{ id: string; ward_person_id: string }>(sql`
      WITH packs (country, adult_age, own_age) AS (VALUES ${packs()})
      UPDATE public.guardianships AS g SET ward_adult_flagged_at = now()
      FROM public.people p
      WHERE p.id = g.ward_person_id
        AND g.status = 'active' AND g.valid_to IS NULL AND g.ward_adult_flagged_at IS NULL
        AND p.birth_date <= ${today} - make_interval(years => ${LOWEST_ADULT_AGE}::int)
        AND p.birth_date <= ${today} - make_interval(years => ${wardAge("adult_age", fallback)})
      RETURNING g.id, g.ward_person_id`);
    for (const row of rows) {
      await audit.record(tx, {
        action: "guardianship.ward.adult",
        resourceType: "guardianship",
        resourceId: row.id,
        changedFields: ["ward_adult_flagged_at"],
      });
      await outbox.publish(tx, "guardianship.ward.adult", {
        guardianshipId: row.id,
        wardPersonId: row.ward_person_id,
      });
    }
    return rows.length;
  });
}

/**
 * Full guardians of wards who reached the own-login age within the last year
 * and have no login: told once each (own_login_age_notified_at).
 */
export async function notifyOwnLoginAge(db: Database, options: AgeOptions): Promise<number> {
  const fallback = getCountryPack(options.defaultCountry).ageRules.ownAccountMinAge;
  return db.withSystem("guardianships:own_login_age", {}, async (tx) => {
    const today = sql`coalesce(${options.today ?? null}::date, current_date)`;
    const { rows } = await tx.execute<{ id: string; ward_person_id: string }>(sql`
      WITH packs (country, adult_age, own_age) AS (VALUES ${packs()})
      UPDATE public.guardianships AS g SET own_login_age_notified_at = now()
      FROM public.people p, LATERAL (SELECT ${wardAge("own_age", fallback)} AS years) own_age
      WHERE p.id = g.ward_person_id
        AND g.status = 'active' AND g.valid_to IS NULL AND g.own_login_age_notified_at IS NULL
        AND g.kind IN ('parent', 'legal_guardian')
        AND p.birth_date <= ${today} - make_interval(years => ${LOWEST_OWN_AGE}::int)
        AND p.birth_date > ${today} - make_interval(years => ${HIGHEST_OWN_AGE + 1}::int)
        AND p.birth_date <= ${today} - make_interval(years => own_age.years)
        AND p.birth_date > ${today} - make_interval(years => own_age.years + 1)
        AND p.anonymized_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.accounts a WHERE a.person_id = p.id)
      RETURNING g.id, g.ward_person_id`);
    for (const row of rows) {
      await outbox.publish(tx, "guardianship.ward.own_login_age", {
        guardianshipId: row.id,
        wardPersonId: row.ward_person_id,
      });
    }
    return rows.length;
  });
}

export function flagAdultWardsTask(db: Database, options: AgeOptions): Task {
  return async (_payload, helpers) => {
    const flagged = await flagAdultWards(db, options);
    if (flagged > 0)
      helpers.logger.info("guardianships flagged: ward reached adult age", { flagged });
    const told = await notifyOwnLoginAge(db, options);
    if (told > 0) helpers.logger.info("guardians told: ward reached own-login age", { told });
  };
}
