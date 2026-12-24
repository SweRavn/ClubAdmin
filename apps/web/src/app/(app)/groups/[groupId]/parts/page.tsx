// SPDX-License-Identifier: AGPL-3.0-only
// The parts of a group (P3.23, ADR 0073 decision 6): voices, patrols or
// lines, with who is in each. Everyone who sees the roster may read; those
// who manage the members divide them. People the reader may not see are only
// counted, and stay where they are when the division is saved.
import { profileWord } from "@laganda/i18n";
import { GROUP_PARTS_MAX, type GroupParts } from "@laganda/shared";
import { PersonName } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getGroup, getGroupParts } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};
type Member = GroupParts["others"][number];

export async function generateMetadata() {
  return { title: (await getTranslations())("profiles.parts.title") };
}

export default async function GroupPartsPage({ params, searchParams }: Props) {
  const [{ groupId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const [group, division] = await Promise.all([getGroup(groupId), getGroupParts(groupId)]);
  if (!division) notFound();
  const word = profileWord(t, group.profile?.words, "part");
  const title = word?.many ?? t("profiles.parts.title");
  const protectedLabel = t("protected.tooltip");
  const { parts, others } = division;
  const editable = division.canManage && !group.archived;

  const person = (m: Member) => (
    <PersonName avatar="xs" person={m.person} protectedLabel={protectedLabel} />
  );
  const row = (m: Member, part: string) => (
    <li
      key={m.membershipId}
      className="flex flex-wrap items-center gap-3 px-3 py-1.5"
      data-testid="part-member"
    >
      <span className="min-w-48 flex-1">{person(m)}</span>
      {editable && parts.length > 0 ? (
        <select
          name={`member.${m.membershipId}`}
          defaultValue={part}
          className={`${inputClass} max-w-48`}
          aria-label={word?.one ?? t("profiles.parts.title")}
        >
          <option value="">{t("profiles.parts.others")}</option>
          {parts.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      ) : null}
    </li>
  );
  const listClass = "divide-y divide-border rounded-lg border border-border bg-raised";
  const lists = (
    <>
      {parts.map((part) => {
        const unseen = part.count - part.members.length;
        return (
          <section key={part.id} className="space-y-2" data-testid="group-part">
            <h2 className="flex flex-wrap items-baseline gap-2 text-lg font-semibold">
              {part.name}
              <span className="text-sm font-normal text-muted">
                {t("profiles.parts.count", { count: part.count })}
              </span>
            </h2>
            {part.members.length > 0 ? (
              <ul className={listClass}>{part.members.map((m) => row(m, part.id))}</ul>
            ) : null}
            {unseen > 0 ? (
              <p className="text-sm text-muted">{t("profiles.parts.hidden", { count: unseen })}</p>
            ) : null}
          </section>
        );
      })}
      {others.length > 0 && parts.length > 0 ? (
        <section className="space-y-2" data-testid="group-part-others">
          <h2 className="text-lg font-semibold">{t("profiles.parts.others")}</h2>
          <ul className={listClass}>{others.map((m) => row(m, ""))}</ul>
        </section>
      ) : null}
    </>
  );

  return (
    <div className="space-y-6" data-testid="group-parts">
      <div className="space-y-1">
        <PageHeading helpTopic="groups.parts">{title}</PageHeading>
        <p className="max-w-prose text-sm text-muted">{t("profiles.parts.intro")}</p>
      </div>
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("profiles.parts.saved")}</Notice> : null}
      {parts.length === 0 ? <p className="text-muted">{t("profiles.parts.none")}</p> : null}
      {editable ? (
        <ActionForm action="group-parts" className="space-y-6" testId="group-parts-form">
          <input type="hidden" name="groupId" value={group.id} />
          {/* What Enter in a field does: save, never the first button below. */}
          <button type="submit" className="sr-only" tabIndex={-1} aria-hidden="true">
            {t("profiles.parts.save")}
          </button>
          <ul className="space-y-2">
            {parts.map((part, i) => (
              <li key={part.id} className="flex flex-wrap items-center gap-2">
                <input type="hidden" name="part" value={part.id} />
                <input
                  name={`name.${part.id}`}
                  defaultValue={part.name}
                  required
                  maxLength={60}
                  aria-label={t("profiles.parts.name")}
                  className={`${inputClass} max-w-xs`}
                />
                {i > 0 ? (
                  <button
                    type="submit"
                    name="up"
                    value={part.id}
                    className={secondaryButtonClass}
                    aria-label={t("profiles.parts.up", { name: part.name })}
                  >
                    <span aria-hidden="true">{"↑"}</span>
                  </button>
                ) : null}
                <button
                  type="submit"
                  name="remove"
                  value={part.id}
                  className={secondaryButtonClass}
                  aria-label={t("profiles.parts.remove", { name: part.name })}
                  data-testid="part-remove"
                >
                  <span aria-hidden="true">{"×"}</span>
                </button>
              </li>
            ))}
          </ul>
          {parts.length < GROUP_PARTS_MAX ? (
            <div className="flex flex-wrap items-center gap-2">
              <input
                // Empty again when the part has been added.
                key={parts.map((p) => p.id).join()}
                name="newPart"
                maxLength={60}
                aria-label={word?.one ?? t("profiles.parts.name")}
                placeholder={word?.one ?? t("profiles.parts.name")}
                className={`${inputClass} max-w-xs`}
                data-testid="part-new"
              />
              <button type="submit" className={secondaryButtonClass} data-testid="part-add">
                {t("profiles.parts.add")}
              </button>
            </div>
          ) : null}
          {lists}
          {parts.length > 0 ? (
            <button type="submit" className={buttonClass} data-testid="parts-save">
              {t("profiles.parts.save")}
            </button>
          ) : null}
        </ActionForm>
      ) : (
        lists
      )}
    </div>
  );
}
