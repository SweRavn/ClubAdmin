// SPDX-License-Identifier: AGPL-3.0-only
// What a group does (ADR 0073): its activity profile and, for a sport, the
// forms it plays, as one line and as one choice. The page to choose on is
// /groups/<id>/profile; a new group chooses in its form.
import {
  activityName,
  enumKey,
  matchFormChoiceName,
  matchFormName,
  profileKindName,
  profileName,
  profileWord,
} from "@laganda/i18n";
import {
  type ActivityProfileList,
  formSuits,
  type GroupDetail,
  type GroupMatchFormats,
  isGeneral,
  isSport,
  localDate,
  type MatchFormatCopy,
  offeredOn,
  onlyFormOf,
  PROFILE_WORDS,
  SHIPPED_MATCH_FORMATS,
  shippedKeyOf,
} from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { getMatchFormats, getTeamForms } from "../server/data.ts";
import { ActionForm, inputClass } from "./action-form.tsx";
import { clubProfile, profileReferenceOf } from "./activity-profiles.tsx";
import { referenceOf } from "./matches.tsx";
import { TapChoice } from "./tap-choice.tsx";

/** Kinds that rarely do anything of their own: no line that offers the choice. */
const ADMINISTRATIVE = new Set(["board", "committee", "collection"]);

/** The forms of a group that does a sport; null for others, and for those who may not see them. */
export const formsOfGroup = (group: GroupDetail): Promise<GroupMatchFormats | null> =>
  isSport(group.profile) ? getTeamForms(group.id) : Promise.resolve(null);

export const choosesActivity = (group: GroupDetail, team: GroupMatchFormats | null) =>
  !group.archived &&
  group.kind !== "collection" &&
  (group.canManage === true || team?.canManage === true);

/** "Volleyboll, 4 mot 4 nivå 6 (från Sektionen) · Ändra", or one line that offers the choice. */
export async function GroupActivityText({
  group,
  team,
}: {
  group: GroupDetail;
  team: GroupMatchFormats | null;
}) {
  const t = await getTranslations();
  const { profile } = group;
  if (!profile) return null;
  const href = `/groups/${group.id}/profile`;
  const chooses = choosesActivity(group, team);
  if (isGeneral(profile) && chooses && !ADMINISTRATIVE.has(group.kind)) {
    return (
      <span data-testid="group-activity-profile">
        <a href={href} className="underline" data-testid="group-profile-link">
          {t("profiles.group.offer")}
        </a>
        {`, ${t("profiles.group.offerHint")}`}
      </span>
    );
  }
  return (
    <span data-testid="group-activity-profile">
      {activityName(t, profile, team?.items.map((i) => i.format) ?? [])}
      {profile.source === "above" && profile.from
        ? ` (${t("profiles.group.above", { group: profile.from.name })})`
        : ""}
      {chooses ? (
        <>
          {" · "}
          <a href={href} className="underline" data-testid="group-profile-link">
            {t("profiles.group.change")}
          </a>
        </>
      ) : null}
    </span>
  );
}

/** The same on the pages where a group is changed, with what it is about. */
export async function GroupActivityLine({ group }: { group: GroupDetail }) {
  const [t, team] = await Promise.all([getTranslations(), formsOfGroup(group)]);
  if (!group.profile || group.kind === "collection") return null;
  return (
    <p className="text-sm" data-testid="group-activity-line">
      <span className="text-muted">{t("profiles.group.title")}: </span>
      <GroupActivityText group={group} team={team} />
    </p>
  );
}

// A form's dates are its federation's: all shipped ones are Swedish.
const today = () => localDate(new Date(), "Europe/Stockholm");

/** What there is to choose from: the shipped forms and the club's own that are in use. */
async function allForms(clubId: string): Promise<MatchFormatCopy[]> {
  const list = await getMatchFormats(clubId, false);
  const forms =
    list?.items.map((i) => i.format) ??
    SHIPPED_MATCH_FORMATS.map((f) => ({ id: null, key: f.key, ...f.format }));
  return forms.filter((f) => offeredOn(f, today()));
}

const bySeries = (forms: readonly MatchFormatCopy[]) => {
  const groups = new Map<string, MatchFormatCopy[]>();
  for (const f of forms) {
    const key = f.id ? "own" : (f.series ?? "");
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  return [...groups];
};

/**
 * The second tap: the forms of the sport. One that is chosen is taken away
 * by a tap, another is added; the first is what a match suggests.
 */
export async function FormChoice({ group, team }: { group: GroupDetail; team: GroupMatchFormats }) {
  const [t, forms] = await Promise.all([getTranslations(), allForms(group.clubId)]);
  const { profile } = group;
  if (!profile) return null;
  const sport = { family: profile.family, sport: group.sport };
  const own = team.source === "group" ? team.items.map((i) => i.format) : [];
  const chosen = own.map(referenceOf);
  const only = onlyFormOf(
    sport,
    SHIPPED_MATCH_FORMATS.map((f) => ({ key: f.key, format: f.format })),
  );
  const offered = forms.filter((f) => formSuits(sport, f));
  const name = (f: MatchFormatCopy) => matchFormChoiceName(t, f, profile);
  if (offered.length === 0) return null;
  const change = (list: string[], label: string, testId: string) => (
    <ActionForm action="group-match-formats">
      <input type="hidden" name="groupId" value={group.id} />
      <input type="hidden" name="formats" value={list.join(" ")} />
      <button type="submit" className="text-sm text-accent underline" data-testid={testId}>
        {label}
      </button>
    </ActionForm>
  );
  return (
    <section id="forms" className="space-y-3" data-testid="group-forms">
      <h2 className="text-lg font-semibold">{t("profiles.group.forms")}</h2>
      {own.length === 0 && only && offered.length === 1 ? (
        <p>{t("profiles.group.formsOnly", { form: matchFormName(t, offered[0]!) })}</p>
      ) : (
        <>
          <p className="max-w-prose text-sm text-muted">
            {team.source === "above" && team.from
              ? t("profiles.group.formsAbove", {
                  group: team.from.name,
                  forms: team.items.map((i) => name(i.format)).join(", "),
                })
              : t("profiles.group.formsHint")}
          </p>
          {own.length > 0 ? (
            <ol className="space-y-1" data-testid="team-forms">
              {own.map((f, index) => {
                const reference = referenceOf(f);
                const rest = chosen.filter((r) => r !== reference);
                return (
                  <li
                    key={reference}
                    className="flex flex-wrap items-baseline gap-x-3 gap-y-1"
                    data-testid="team-form"
                  >
                    <span className="font-medium">{name(f)}</span>
                    {index === 0 ? (
                      <span className="text-sm text-muted">{t("matchRules.suggested")}</span>
                    ) : (
                      change(
                        [reference, ...rest],
                        t("matchRules.firstForm", { form: name(f) }),
                        "team-form-first",
                      )
                    )}
                    {change(
                      rest,
                      t("matchRules.removeForm", { form: name(f) }),
                      "team-form-remove",
                    )}
                  </li>
                );
              })}
            </ol>
          ) : null}
          <ActionForm action="group-match-formats" className="space-y-3">
            <input type="hidden" name="groupId" value={group.id} />
            {bySeries(offered).map(([series, items]) => {
              const label =
                series === "own"
                  ? t("profiles.group.formsOwn")
                  : series
                    ? t(enumKey("matches.series", series))
                    : null;
              return (
                <fieldset key={series} className="space-y-2">
                  <legend
                    className={label && items.length > 1 ? "text-sm font-semibold" : "sr-only"}
                  >
                    {label ?? t("profiles.group.forms")}
                  </legend>
                  <div className="flex flex-wrap gap-2">
                    {items.map((f) => {
                      const reference = referenceOf(f);
                      const on = chosen.includes(reference);
                      return (
                        <TapChoice
                          key={reference}
                          name="formats"
                          value={(on
                            ? chosen.filter((r) => r !== reference)
                            : [...chosen, reference]
                          ).join(" ")}
                          chosen={on}
                          testId={`group-form-${f.key ?? f.id}`}
                        >
                          {name(f)}
                        </TapChoice>
                      );
                    })}
                  </div>
                </fieldset>
              );
            })}
          </ActionForm>
        </>
      )}
    </section>
  );
}

/** What the choice brings, with where it is: nothing more is needed. */
export async function GroupHas({
  group,
  team,
}: {
  group: GroupDetail;
  team: GroupMatchFormats | null;
}) {
  const t = await getTranslations();
  const { profile } = group;
  if (!profile || group.kind === "collection") return null;
  const forms = team?.items.map((i) => i.format) ?? [];
  const training = shippedKeyOf(profile, group.sport);
  const own = `/groups/${group.id}`;
  const club = `/clubs/${group.clubId}`;
  const links: Record<string, string | null> = {
    rules: `${own}/rules`,
    playing_time: group.canManagePlayingTime ? `${own}/playing-time` : null,
    training_plans: `${club}/training${training ? `?profile=${training}` : ""}`,
    repertoire: `${own}/works`,
    badges: group.canGiveBadges ? `${own}/badges` : null,
  };
  const label = (tool: string) => {
    if (tool === "rules" && forms[0]) {
      return `${t("profiles.toolNames.rules")}: ${matchFormChoiceName(t, forms[0], profile)}`;
    }
    return tool === "training_plans" && training
      ? t("profiles.group.hasTraining", {
          name: profileName(t, { key: training, name: training }),
        })
      : t(enumKey("profiles.toolNames", tool));
  };
  const words = PROFILE_WORDS.flatMap((w) => profileWord(t, profile.words, w)?.many ?? []);
  const facts = [
    { label: t("profiles.group.hasKinds"), text: profile.kinds.map((k) => profileKindName(t, k)) },
    { label: t("profiles.group.hasWords"), text: words },
  ].filter((f) => f.text.length > 0);
  return (
    <section className="space-y-2" data-testid="group-has">
      <h2 className="text-lg font-semibold">{t("profiles.group.has")}</h2>
      <ul className="max-w-prose space-y-2">
        {profile.tools.map((tool) => {
          const href = links[tool];
          return (
            <li key={tool} data-testid={`group-has-${tool}`}>
              {href ? (
                <a href={href} className="font-medium text-accent underline">
                  {label(tool)}
                </a>
              ) : (
                <span className="font-medium">{label(tool)}</span>
              )}
              <span className="block text-sm text-muted">
                {t(enumKey("profiles.toolIntros", tool))}
              </span>
            </li>
          );
        })}
        {facts.map((f) => (
          <li key={f.label}>
            <span className="font-medium">{f.label}</span>
            <span className="block text-sm text-muted">{f.text.join(", ")}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What a new group does, as one list: a sport, or a sport and a form of it. */
export async function ActivitySelect({
  clubId,
  list,
  parent,
  value = "",
}: {
  clubId: string;
  list: ActivityProfileList;
  /** The group it is made under, when that is known. */
  parent?: GroupDetail | null | undefined;
  value?: string | undefined;
}) {
  const [t, forms] = await Promise.all([getTranslations(), allForms(clubId)]);
  const nameOf = (p: { key: string | null; name: string }) => profileName(t, p);
  const club = clubProfile(list).profile;
  const inherited = parent?.profile
    ? t("profiles.group.inheritFrom", { group: parent.name, name: nameOf(parent.profile) })
    : t("profiles.group.inheritClub", {
        name: club ? nameOf({ key: club.key, name: club.content.name }) : "",
      });
  const items = list.items
    .filter((p) => !p.archived)
    .map((p) => {
      const profile = { key: p.key, name: p.content.name };
      return {
        value: profileReferenceOf(p),
        name: nameOf(profile),
        forms:
          isSport(p.content) && p.content.sport
            ? forms
                .filter((f) => formSuits(p.content, f) && (f.key || p.key))
                .map((f) => ({
                  value: `${profileReferenceOf(p)} ${referenceOf(f)}`,
                  name: activityName(t, profile, [f]),
                }))
            : [],
      };
    });
  const several = items.filter((i) => i.forms.length > 1);
  return (
    <label className="block space-y-1">
      <span className="text-sm">{t("profiles.group.new")}</span>
      <select
        name="activity"
        className={inputClass}
        defaultValue={value}
        data-testid="group-activity"
      >
        <option value="">{inherited}</option>
        {several.map((i) => (
          <optgroup key={i.value} label={i.name}>
            <option value={i.value}>{i.name}</option>
            {i.forms.map((f) => (
              <option key={f.value} value={f.value}>
                {f.name}
              </option>
            ))}
          </optgroup>
        ))}
        <optgroup label={t("profiles.group.selectOther")}>
          {items
            .filter((i) => i.forms.length <= 1)
            .map((i) => (
              <option key={i.value} value={i.value}>
                {i.name}
              </option>
            ))}
        </optgroup>
      </select>
    </label>
  );
}
