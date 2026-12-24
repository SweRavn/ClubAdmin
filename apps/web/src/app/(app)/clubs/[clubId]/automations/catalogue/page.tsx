// SPDX-License-Identifier: AGPL-3.0-only
// The automation catalogue (P3.18, ADR 0066): Laganda's official applets,
// those other clubs offered and operators approved, and the club's own, by
// category (the trigger's) and searched by name and description in the
// reader's language. Each opens its page to read it and install it.
import { enumKey } from "@laganda/i18n";
import {
  type AppletSummary,
  AUTOMATION_TRIGGER_CATEGORIES,
  automationTrigger,
} from "@laganda/shared";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { buttonClass, inputClass } from "../../../../../../components/action-form.tsx";
import {
  automationAccess,
  AutomationsNav,
  localized,
  triggerName,
} from "../../../../../../components/automations.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import {
  getAppletCatalogue,
  getAutomations,
  getClubApplets,
} from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("automations.catalogue.title") };
}

export default async function CataloguePage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const { club, manage } = await automationAccess(clubId);
  if (!manage) notFound();
  const [catalogue, own, installed] = await Promise.all([
    getAppletCatalogue(null),
    getClubApplets(club.id),
    getAutomations(club.id),
  ]);
  const category = AUTOMATION_TRIGGER_CATEGORIES.find((c) => c === query.category) ?? null;
  const q = typeof query.q === "string" ? query.q.trim().toLocaleLowerCase(locale) : "";
  const installedApplets = new Set(installed.items.map((i) => i.applet.id));
  // Listed applets, then the club's own that are not listed (private, offered, ...).
  const all: AppletSummary[] = [
    ...catalogue.items,
    ...own.items.filter((a) => !catalogue.items.some((c) => c.id === a.id)),
  ];
  const shown = all.filter((a) => {
    if (category && automationTrigger(a.trigger)?.category !== category) return false;
    if (!q) return true;
    return `${localized(a.name, locale)} ${localized(a.description, locale)}`
      .toLocaleLowerCase(locale)
      .includes(q);
  });
  const base = `/clubs/${club.id}/automations/catalogue`;
  const link = (c: string | null) => {
    const p = new URLSearchParams();
    if (c) p.set("category", c);
    if (q) p.set("q", q);
    const s = p.toString();
    return s ? `${base}?${s}` : base;
  };

  return (
    <div className="space-y-6" data-testid="automation-catalogue">
      <div>
        <PageHeading helpTopic="automations.club">{t("automations.catalogue.title")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("automations.catalogue.intro")}</p>
      </div>
      <AutomationsNav clubId={club.id} current="catalogue" />
      <form method="get" action={base} className="flex flex-wrap items-end gap-2" role="search">
        {category ? <input type="hidden" name="category" value={category} /> : null}
        <label className="space-y-1">
          <span className="block text-sm font-medium">{t("automations.catalogue.search")}</span>
          <input
            type="search"
            name="q"
            defaultValue={typeof query.q === "string" ? query.q : ""}
            className={inputClass}
            data-testid="catalogue-search"
          />
        </label>
        <button type="submit" className={buttonClass}>
          {t("automations.catalogue.searchButton")}
        </button>
      </form>
      <nav
        className="flex flex-wrap gap-2 text-sm"
        aria-label={t("automations.catalogue.categories")}
      >
        {[null, ...AUTOMATION_TRIGGER_CATEGORIES].map((c) => (
          <a
            key={c ?? "all"}
            href={link(c)}
            aria-current={c === category ? "page" : undefined}
            className={
              c === category
                ? "rounded bg-accent-soft px-2 py-1 font-medium"
                : "rounded border border-border px-2 py-1"
            }
            data-testid={`catalogue-category-${c ?? "all"}`}
          >
            {c ? t(enumKey("automations.categories", c)) : t("automations.catalogue.all")}
          </a>
        ))}
      </nav>
      {shown.length === 0 ? (
        <p className="text-muted">{t("automations.catalogue.empty")}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {shown.map((a) => (
            <li
              key={a.id}
              className="space-y-1 rounded-lg border border-border bg-raised p-4"
              data-testid="catalogue-applet"
              data-applet-key={a.key}
            >
              <a
                href={`${base}/${a.id}`}
                className="font-semibold text-accent underline-offset-2 hover:underline"
              >
                {localized(a.name, locale)}
              </a>
              <p className="text-sm">{localized(a.description, locale)}</p>
              <p className="text-xs text-muted">
                {triggerName(t, a.trigger)}
                {" · "}
                {a.publisher
                  ? t("automations.publisher", { club: a.publisher.name })
                  : t("automations.official")}
                {a.publisher?.clubId === club.id
                  ? ` · ${t(enumKey("automations.appletStatus", a.status))}`
                  : ""}
                {installedApplets.has(a.id) ? ` · ${t("automations.catalogue.installed")}` : ""}
              </p>
            </li>
          ))}
        </ul>
      )}
      {catalogue.nextCursor ? (
        <p className="text-sm text-muted">{t("automations.catalogue.more")}</p>
      ) : null}
    </div>
  );
}
