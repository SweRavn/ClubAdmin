// SPDX-License-Identifier: AGPL-3.0-only
// Cost centres and projects (ADR 0063, amendment of 2026-12-26): the cost
// centres as a tree (a team's under its section's, ADR 0069) and the
// projects, each with a link to what it brought in and cost. Those who keep
// the books add, rename and deactivate them, and make cost centres for the
// club's groups that have none; readers see the lists.
import { enumKey } from "@laganda/i18n";
import type { AccountingObject, GroupList } from "@laganda/shared";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  accountingAccess,
  AccountingTabs,
  centreTree,
  DimensionsExplained,
  formatDay,
  objectLabel,
  treeOrder,
} from "../../../../../../components/accounting.tsx";
import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import {
  getAccountingObjects,
  getAccountingSettings,
  getClub,
  getClubEvents,
  getClubGroups,
} from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("accounting.objects.title") };
}

/** Events a project may be made for: those of the last two months and the coming ones. */
const EVENTS_BACK_MS = 60 * 24 * 3_600_000;

export default async function AccountingObjectsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const club = await getClub(clubId);
  const access = await accountingAccess(club.id);
  if (!access.read) forbidden();
  const settings = await getAccountingSettings(club.id, locale);
  const on = settings.page?.enabled === true;
  const today = new Date(Math.floor(Date.now() / 86_400_000) * 86_400_000);
  const [objects, groups, events] = await Promise.all([
    on ? getAccountingObjects(club.id) : { items: [] },
    on && access.manage ? getClubGroups(club.id) : [],
    on && access.manage
      ? getClubEvents(club.id, new Date(today.getTime() - EVENTS_BACK_MS).toISOString())
      : { items: [] },
  ]);
  const centres = centreTree(objects.items.filter((o) => o.dimension === "cost_centre"));
  const projects = objects.items.filter((o) => o.dimension === "project");
  const taken = new Set(objects.items.flatMap((o) => o.groupId ?? o.eventId ?? []));
  // A collection has no cost centre; its groups have their own (ADR 0069).
  const without = groups.filter((g) => !g.archived && g.kind !== "collection" && !taken.has(g.id));
  const free = events.items.filter((e) => e.status !== "cancelled" && !taken.has(e.id));
  const count = typeof query.created === "string" ? Number(query.created) : null;
  const notice =
    query.added === "cost_centre" || query.added === "project"
      ? query.added
      : query.saved
        ? "saved"
        : null;
  const failed = typeof query.error === "string" && !query.edit;
  const base = `/clubs/${club.id}/accounting/objects`;
  const list = (items: readonly { object: AccountingObject; level: number }[], testId: string) => (
    <ul className="divide-y divide-border rounded-lg border border-border" data-testid={testId}>
      {items.map(({ object, level }) => (
        <ObjectRow
          key={object.id}
          object={object}
          level={level}
          clubId={club.id}
          base={base}
          canManage={access.manage}
          editing={query.edit === object.id}
        />
      ))}
    </ul>
  );

  return (
    <div className="space-y-6" data-testid="accounting-objects-page">
      <div className="space-y-1">
        <PageHeading helpTopic="accounting.objects">{t("accounting.objects.title")}</PageHeading>
        <p className="max-w-prose text-muted">{t("accounting.objects.intro")}</p>
      </div>
      {on ? <AccountingTabs clubId={club.id} current="objects" /> : null}
      <FormError code={query.error ?? settings.error ?? undefined} />
      {notice ? <Notice>{t(enumKey("accounting.objects.notices", notice))}</Notice> : null}
      {count !== null && Number.isInteger(count) ? (
        <Notice>{t("accounting.objects.notices.created", { count })}</Notice>
      ) : null}
      {settings.page && !on ? (
        // The overview says what it gives and who turns it on.
        <p>
          <a href={`/clubs/${club.id}/accounting`} className="text-accent underline">
            {t("accounting.off.title")}
          </a>
        </p>
      ) : null}
      {on ? (
        <>
          <DimensionsExplained />
          <section className="space-y-3" aria-labelledby="cost-centres">
            <h2 id="cost-centres" className="text-lg font-semibold">
              {t("accounting.objects.costCentres")}
            </h2>
            {centres.length > 0 ? (
              list(centres, "cost-centres")
            ) : (
              <p>{t("accounting.objects.noCostCentres")}</p>
            )}
            {access.manage ? (
              <>
                {without.length > 0 ? <ForGroups clubId={club.id} groups={without} /> : null}
                <details open={failed} data-testid="add-cost-centre">
                  <summary className="cursor-pointer font-medium text-accent">
                    {t("accounting.objects.addCostCentre")}
                  </summary>
                  <AddObject
                    clubId={club.id}
                    dimension="cost_centre"
                    options={treeOrder(without, (g) => g.parentGroupId).map(
                      ({ object: g, level }) => ({
                        id: g.id,
                        name: `${"\u00a0\u00a0".repeat(level)}${g.name}`,
                      }),
                    )}
                  />
                </details>
              </>
            ) : null}
          </section>
          <section className="space-y-3" aria-labelledby="projects">
            <h2 id="projects" className="text-lg font-semibold">
              {t("accounting.objects.projects")}
            </h2>
            {projects.length > 0 ? (
              list(
                projects.map((object) => ({ object, level: 0 })),
                "projects",
              )
            ) : (
              <p>{t("accounting.objects.noProjects")}</p>
            )}
            {access.manage ? (
              <details open={failed} data-testid="add-project">
                <summary className="cursor-pointer font-medium text-accent">
                  {t("accounting.objects.addProject")}
                </summary>
                <AddObject
                  clubId={club.id}
                  dimension="project"
                  options={free.map((e) => ({
                    id: e.id,
                    name: `${e.title} · ${formatDay(e.startsAt.slice(0, 10), locale)}`,
                  }))}
                />
              </details>
            ) : null}
          </section>
        </>
      ) : null}
    </div>
  );
}

/** One tap for all the groups that have none, or those left ticked. */
async function ForGroups({ clubId, groups }: { clubId: string; groups: GroupList["items"] }) {
  const t = await getTranslations("accounting.objects");
  return (
    <ActionForm
      action="accounting-group-cost-centres"
      className="space-y-3 rounded-lg border border-border p-3"
      testId="group-cost-centres"
    >
      <input type="hidden" name="clubId" value={clubId} />
      <fieldset className="space-y-2">
        <legend className="font-medium">{t("forGroups")}</legend>
        <p className="max-w-prose text-sm text-muted">{t("forGroupsIntro")}</p>
        <div className="grid gap-x-4 sm:grid-cols-2">
          {treeOrder(groups, (g) => g.parentGroupId).map(({ object: g, level }) => (
            <label
              key={g.id}
              className="flex min-h-9 items-center gap-2"
              style={{ paddingInlineStart: `${level}rem` }}
            >
              <input type="checkbox" name="groupId" value={g.id} defaultChecked />
              <span className="min-w-0 break-words">{g.name}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <button type="submit" className={buttonClass} data-testid="group-cost-centres-submit">
        {t("forGroupsSubmit")}
      </button>
    </ActionForm>
  );
}

async function AddObject({
  clubId,
  dimension,
  options,
}: {
  clubId: string;
  dimension: AccountingObject["dimension"];
  /** The groups or events it may belong to. */
  options: readonly { id: string; name: string }[];
}) {
  const t = await getTranslations("accounting.objects");
  const centre = dimension === "cost_centre";
  return (
    <ActionForm
      action="accounting-object-create"
      className="mt-3 grid max-w-2xl gap-3 sm:grid-cols-2"
      testId={centre ? "add-cost-centre-form" : "add-project-form"}
    >
      <input type="hidden" name="clubId" value={clubId} />
      <input type="hidden" name="dimension" value={dimension} />
      <label className="space-y-1">
        <span className="text-sm font-medium">{t("name")}</span>
        <input name="name" required maxLength={100} autoComplete="off" className={inputClass} />
      </label>
      <label className="space-y-1">
        <span className="text-sm font-medium">{t("code")}</span>
        <input name="code" maxLength={20} autoComplete="off" className={inputClass} />
      </label>
      <p className="text-sm text-muted sm:col-span-2">{t("codeHint")}</p>
      {options.length > 0 ? (
        <label className="space-y-1 sm:col-span-2">
          <span className="text-sm font-medium">{t(centre ? "group" : "event")}</span>
          <select name={centre ? "groupId" : "eventId"} className={inputClass}>
            <option value="">{t(centre ? "noGroup" : "noEvent")}</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <div className="sm:col-span-2">
        <button type="submit" className={buttonClass}>
          {t(centre ? "addCostCentreSubmit" : "addProjectSubmit")}
        </button>
      </div>
    </ActionForm>
  );
}

async function ObjectRow({
  object,
  level,
  clubId,
  base,
  canManage,
  editing,
}: {
  object: AccountingObject;
  level: number;
  clubId: string;
  base: string;
  canManage: boolean;
  editing: boolean;
}) {
  const t = await getTranslations("accounting.objects");
  const project = object.dimension === "project";
  const report = `/clubs/${clubId}/accounting/reports?${new URLSearchParams({
    report: "income-statement",
    [project ? "projectId" : "costCentreId"]: object.id,
  })}`;
  const owner = object.groupId
    ? { href: `/groups/${object.groupId}`, label: t("groupTag") }
    : object.eventId
      ? { href: `/events/${object.eventId}`, label: t("eventTag") }
      : null;
  const ids = (
    <>
      <input type="hidden" name="clubId" value={clubId} />
      <input type="hidden" name="objectId" value={object.id} />
    </>
  );
  return (
    <li
      id={`object-${object.id}`}
      className="scroll-mt-24 space-y-3 p-3"
      data-testid="accounting-object"
      data-level={level}
      data-active={object.active}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div
          className="min-w-0 flex-1 basis-56"
          style={{ paddingInlineStart: `${level * 1.25}rem` }}
        >
          <p className={object.active ? "font-medium break-words" : "text-muted break-words"}>
            {objectLabel(object)}
            {object.active ? null : (
              <span className="ml-2 rounded-full bg-surface px-2 py-0.5 text-sm font-normal">
                {t("inactive")}
              </span>
            )}
          </p>
          {owner ? (
            <a href={owner.href} className="text-sm text-muted underline">
              {owner.label}
            </a>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <a href={report} className="underline" data-testid="object-report">
            {t("report")}
          </a>
          {canManage ? (
            <>
              <a
                href={editing ? base : `${base}?edit=${object.id}#object-${object.id}`}
                className="text-accent underline"
                aria-label={t("editName", { name: object.name })}
                aria-expanded={editing}
                data-testid="object-edit"
              >
                {t("edit")}
              </a>
              <ActionForm action="accounting-object-active">
                {ids}
                <input type="hidden" name="active" value={object.active ? "false" : "true"} />
                <button type="submit" className={secondaryButtonClass} data-testid="object-toggle">
                  {t(object.active ? "deactivate" : "activate")}
                </button>
              </ActionForm>
            </>
          ) : null}
        </div>
      </div>
      {canManage && editing ? (
        <ActionForm
          action="accounting-object-update"
          className="grid max-w-2xl gap-3 rounded-md bg-surface p-3 sm:grid-cols-2"
          testId="object-editing"
        >
          {ids}
          <label className="space-y-1">
            <span className="text-sm font-medium">{t("name")}</span>
            <input
              name="name"
              required
              maxLength={100}
              defaultValue={object.name}
              className={inputClass}
            />
          </label>
          <label className="space-y-1">
            <span className="text-sm font-medium">{t("code")}</span>
            <input
              name="code"
              required
              maxLength={20}
              defaultValue={object.code}
              className={inputClass}
            />
          </label>
          <p className="text-sm text-muted sm:col-span-2">{t("codeRule")}</p>
          <div className="sm:col-span-2">
            <button type="submit" className={secondaryButtonClass} data-testid="object-save">
              {t("save")}
            </button>
          </div>
        </ActionForm>
      ) : null}
    </li>
  );
}
