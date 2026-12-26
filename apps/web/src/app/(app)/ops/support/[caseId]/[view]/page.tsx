// SPDX-License-Identifier: AGPL-3.0-only
// What a club lets the one who handles its case read (P3.26 part D): one part
// per page. The API writes the opening in the club's log and asks for the
// access each time; nothing is kept here.
import { enumKey } from "@laganda/i18n";
import { SUPPORT_VIEWS, type SupportView } from "@laganda/shared";
import { BackLink, LinkButton } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { FormError } from "../../../../../../components/form-error.tsx";
import { one, opsFormats } from "../../../../../../components/ops.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { permissionName, roleName } from "../../../../../../components/roles.ts";
import { getOpsSupportCase, openSupportView } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ caseId: string; view: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.support.access.title") };
}

type Row = { key: string; title: string; facts: string[] };

export default async function OpsSupportViewPage({ params, searchParams }: Props) {
  const [{ caseId, view: name }, query] = await Promise.all([params, searchParams]);
  const view: SupportView | undefined = SUPPORT_VIEWS.find((v) => v === name);
  if (!view) notFound();
  const [t, locale, format] = await Promise.all([getTranslations(), getLocale(), opsFormats()]);
  const back = `/ops/support/${caseId}`;
  const opened = await openSupportView(caseId, view, one(query.cursor) || null);
  const heading = (
    <>
      <BackLink href={back}>{t("ops.support.title")}</BackLink>
      <PageHeading helpTopic="ops.support">{t(`ops.support.views.${view}`)}</PageHeading>
    </>
  );
  if (!opened) {
    return (
      <div className="space-y-6" data-testid="ops-support-view-shut">
        {heading}
        <FormError code="support_access_missing" />
      </div>
    );
  }
  let rows: Row[];
  let nextCursor: string | null = null;
  if (opened.view === "settings") {
    const s = opened.data;
    rows = (
      [
        ["name", s.name],
        ["country", s.country],
        ["locale", t(enumKey("locales", s.locale))],
        ["timeZone", s.timeZone],
        ["accessState", t(enumKey("ops.accessStates", s.accessState))],
        ["joinPolicy", t(enumKey("joinPolicies", s.joinPolicy))],
      ] as const
    ).map(([key, value]) => ({ key, title: value, facts: [t(`ops.support.fields.${key}`)] }));
  } else if (opened.view === "groups") {
    nextCursor = opened.data.nextCursor;
    rows = opened.data.items.map((g) => ({
      key: g.id,
      title: g.name,
      facts: [
        t(enumKey("kinds", g.kind)),
        ...(g.archived ? [t("ops.support.fields.archived")] : []),
      ],
    }));
  } else if (opened.view === "roles") {
    rows = opened.data.items.map((r) => ({
      key: r.id,
      title: roleName(t, locale, {
        scope: r.scope === "club" ? "club" : "group",
        templateKey: r.key,
        names: r.names,
      }),
      facts: [
        t("ops.support.fields.holders", { count: r.holders }),
        ...r.permissions.map((p) => permissionName(t, p)),
      ],
    }));
  } else {
    nextCursor = opened.data.nextCursor;
    rows = opened.data.items.map((m) => ({
      key: String(m.memberNumber),
      title: m.name,
      facts: [
        `${t("ops.support.fields.number")} ${m.memberNumber}`,
        t(enumKey("membershipStatus", m.status)),
        `${t("ops.support.fields.type")}: ${t(enumKey("membershipTypes", m.membershipType))}`,
        ...(m.groups.length > 0 ? [m.groups.join(", ")] : []),
      ],
    }));
  }
  const until = (await getOpsSupportCase(caseId))?.accessUntil;
  return (
    <div className="space-y-6" data-testid="ops-support-view" data-view={view}>
      {heading}
      {until ? (
        <p className="max-w-prose text-sm" data-testid="ops-support-logged">
          {t("ops.support.access.logged", { until: format.time(until) })}
        </p>
      ) : null}
      {view === "members" ? (
        <p className="max-w-prose text-sm text-muted">{t("ops.support.membersHelp")}</p>
      ) : null}
      <ul className="divide-y divide-border">
        {rows.map((r) => (
          <li key={r.key} className="py-2" data-testid="ops-support-row">
            <span className="block break-words font-medium">{r.title}</span>
            <span className="block break-words text-sm text-muted">{r.facts.join(" · ")}</span>
          </li>
        ))}
      </ul>
      {nextCursor ? (
        <LinkButton href={`${back}/${view}?cursor=${nextCursor}`}>{t("ops.more")}</LinkButton>
      ) : null}
    </div>
  );
}
