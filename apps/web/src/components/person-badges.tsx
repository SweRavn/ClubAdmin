// SPDX-License-Identifier: AGPL-3.0-only
// A person's badges in a club on the person page (P3.23 part C): the API
// answers the person, their guardians and their groups' leaders only.
import { getLocale, getTranslations } from "next-intl/server";

import { getPersonBadges } from "../server/data.ts";

export async function PersonBadges({ personId, clubId }: { personId: string; clubId: string }) {
  const badges = await getPersonBadges(personId, clubId);
  // Most clubs have none: then nothing is said about them.
  if (!badges || badges.items.length === 0) return null;
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  // A calendar date: formatted without a time zone shift.
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" });
  return (
    <section aria-labelledby="person-badges" className="space-y-2" data-testid="person-badges">
      <h2 id="person-badges" className="text-lg font-semibold">
        {t("badges.title")}
      </h2>
      <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
        {badges.items.map(({ id, badge, awardedOn }) => (
          <li key={id} className="px-3 py-2" data-testid="person-badge">
            <p className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-medium">{badge.name}</span>
              <span className="text-sm text-muted">
                {date.format(new Date(`${awardedOn}T00:00:00Z`))}
              </span>
            </p>
            {badge.description ? <p className="text-sm text-muted">{badge.description}</p> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
