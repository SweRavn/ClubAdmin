// SPDX-License-Identifier: AGPL-3.0-only
// A group's badges (P3.23 part C, ADR 0073): its leaders give one to several
// at once, by patrol where the group is divided, and see who has which.
import { personLabel, PersonName } from "@laganda/ui";
import { LinkButton, quietButtonClass, TextLink } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getGroup, getGroupBadges, getGroupParts } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("badges.title") };
}

export default async function GroupBadgesPage({ params, searchParams }: Props) {
  const [{ groupId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const [group, view, division] = await Promise.all([
    getGroup(groupId),
    getGroupBadges(groupId),
    getGroupParts(groupId),
  ]);
  if (!view) notFound();
  const protectedLabel = t("protected.tooltip");
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  const inPart = new Map(
    (division?.parts ?? []).flatMap((p) => p.members.map((m) => [m.person.id, p.id] as const)),
  );
  // Each patrol with its members; those in none (the leaders) last.
  const sections = [
    ...(division?.parts ?? []).map((p) => ({
      name: p.name,
      people: view.people.filter((x) => inPart.get(x.person.id) === p.id),
    })),
    {
      name: division?.parts.length ? t("profiles.parts.others") : null,
      people: view.people.filter((x) => !inPart.has(x.person.id)),
    },
  ].filter((s) => s.people.length > 0);
  const given = view.badges.filter((b) => !b.archived);
  return (
    <div className="space-y-6" data-testid="group-badges">
      <div className="space-y-1">
        <PageHeading helpTopic="badges.award">{t("badges.title")}</PageHeading>
        <p className="text-sm">
          <LinkButton href={`/clubs/${group.clubId}/badges`}>{t("badges.all")}</LinkButton>
        </p>
      </div>
      <FormError code={query.error} />
      {query.saved === "given" ? <Notice>{t("badges.given")}</Notice> : null}
      {query.saved === "takenBack" ? <Notice>{t("badges.takenBack")}</Notice> : null}
      {!view.offered ? (
        <p className="text-muted">{t("badges.off")}</p>
      ) : given.length === 0 ? (
        <p className="text-muted">{t("badges.noneInClub")}</p>
      ) : group.archived ? null : (
        <ActionForm
          action="badge-give"
          back={`/groups/${group.id}/badges`}
          className="max-w-2xl space-y-3 rounded-lg border border-border bg-raised p-4"
          testId="give-badge-form"
        >
          <input type="hidden" name="groupId" value={group.id} />
          <p className="text-sm text-muted">{t("badges.groupIntro")}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              {t("badges.which")}
              <select name="badgeId" required defaultValue="" className={inputClass}>
                <option value="" disabled />
                {given.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              {t("badges.when")}
              <input
                type="date"
                name="awardedOn"
                required
                defaultValue={new Date().toISOString().slice(0, 10)}
                className={inputClass}
              />
            </label>
          </div>
          <p className="text-sm font-medium">{t("badges.who")}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            {sections.map((s) => (
              <fieldset key={s.name ?? ""} className="space-y-1">
                {s.name ? <legend className="text-sm font-semibold">{s.name}</legend> : null}
                {s.people.map(({ person }) => (
                  <label key={person.id} className="flex items-center gap-2">
                    <input type="checkbox" name="personId" value={person.id} />
                    <PersonName avatar="xs" person={person} protectedLabel={protectedLabel} />
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
          <button type="submit" className={buttonClass} data-testid="badge-give">
            {t("badges.give")}
          </button>
        </ActionForm>
      )}
      {view.badges.map((badge) => {
        const have = view.people.flatMap(({ person, awards }) =>
          awards.filter((a) => a.badgeId === badge.id).map((award) => ({ person, award })),
        );
        if (have.length === 0) return null;
        return (
          <section key={badge.id} className="space-y-2" data-testid="group-badge">
            <h2 className="text-lg font-semibold">
              {badge.name}
              {badge.archived ? (
                <span className="text-sm font-normal text-muted">{` · ${t("badges.archived")}`}</span>
              ) : null}
            </h2>
            <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
              {have.map(({ person, award }) => (
                <li key={award.id} className="flex flex-wrap items-center gap-3 px-3 py-1.5">
                  <TextLink href={`/people/${person.id}?clubId=${group.clubId}`}>
                    <PersonName avatar="xs" person={person} protectedLabel={protectedLabel} />
                  </TextLink>
                  <span className="text-sm text-muted">
                    {date.format(new Date(`${award.awardedOn}T00:00:00Z`))}
                  </span>
                  <ActionForm action="badge-take-back" className="ml-auto">
                    <input type="hidden" name="groupId" value={group.id} />
                    <input type="hidden" name="awardId" value={award.id} />
                    <button
                      type="submit"
                      className={quietButtonClass}
                      aria-label={t("badges.takeBackFrom", {
                        badge: badge.name,
                        name: personLabel(person),
                      })}
                    >
                      {t("badges.takeBack")}
                    </button>
                  </ActionForm>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {view.hidden > 0 ? (
        <p className="text-sm text-muted">{t("badges.hidden", { count: view.hidden })}</p>
      ) : null}
    </div>
  );
}
