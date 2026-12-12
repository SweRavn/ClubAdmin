// SPDX-License-Identifier: AGPL-3.0-only
// The operators' watched sources (P3.19 part A): every source clubs watch
// with its health (status, failures in a row, the last error's code, the
// last success) and how many clubs follow it, never which. Operators
// switch a source off or on with one tap (ADR 0055) and add a feed to the
// catalogue of a country. The console asks for the second factor (the
// layout).
import { forbidden } from "next/navigation";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { sourceName, SourceStatus } from "../../../../components/watches.tsx";
import { getOpsWatchSources } from "../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** The countries with a watch catalogue (the country packs). */
const COUNTRIES = ["SE", "NO"] as const;

export async function generateMetadata() {
  return { title: (await getTranslations())("watches.ops.title") };
}

export default async function OpsWatchSourcesPage({ searchParams }: Props) {
  const [query, t, locale, timeZone] = await Promise.all([
    searchParams,
    getTranslations(),
    getLocale(),
    getTimeZone(),
  ]);
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const page = await getOpsWatchSources(cursor);
  if (!page) forbidden();
  const when = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone }).format(
      new Date(iso),
    );
  const countries = new Intl.DisplayNames([locale], { type: "region" });
  return (
    <div className="space-y-6" data-testid="ops-watch-sources">
      <div>
        <h1 className="text-2xl font-semibold">{t("watches.ops.title")}</h1>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("watches.ops.intro")}</p>
      </div>
      <FormError code={query.error} />
      {query.added ? <Notice>{t("watches.ops.added")}</Notice> : null}
      {page.items.length === 0 ? (
        <p className="text-muted">{t("watches.ops.empty")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {page.items.map((s) => {
            const name = sourceName(s.name, locale);
            const enabled = s.status !== "disabled";
            return (
              <li
                key={s.id}
                className="flex flex-wrap items-center gap-3 p-3"
                data-testid="ops-watch-source"
                data-source-id={s.id}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-medium">{name}</p>
                  <p className="truncate text-xs text-muted">{s.url}</p>
                  <p className="text-sm text-muted">
                    <SourceStatus source={s} />
                    {` · ${s.addedByClub ? t("watches.ops.club") : t("watches.ops.catalogue")}`}
                    {s.country ? ` · ${countries.of(s.country) ?? s.country}` : ""}
                    {` · ${t(`watches.kinds.${s.kind}`)}`}
                    {" · "}
                    <span data-testid="ops-watch-source-followers">
                      {t("watches.ops.followers", { count: s.followers })}
                    </span>
                  </p>
                  <p className="text-sm text-muted">
                    {s.lastSuccessAt
                      ? t("watches.ops.lastSuccess", { when: when(s.lastSuccessAt) })
                      : t("watches.ops.never")}
                    {s.failures > 0 ? ` · ${t("watches.ops.failures", { count: s.failures })}` : ""}
                    {s.lastError ? ` · ${t("watches.ops.lastError", { code: s.lastError })}` : ""}
                  </p>
                </div>
                {/* One tap (ADR 0055): switching a source off or on saves at once. */}
                <ActionForm action="ops-watch-source-enabled">
                  <input type="hidden" name="sourceId" value={s.id} />
                  <input type="hidden" name="enabled" value={enabled ? "false" : "true"} />
                  <button
                    type="submit"
                    role="switch"
                    aria-checked={enabled}
                    aria-label={
                      enabled
                        ? t("watches.ops.disable", { name })
                        : t("watches.ops.enable", { name })
                    }
                    className={secondaryButtonClass}
                    data-testid="ops-watch-source-toggle"
                  >
                    {enabled ? t("watches.ops.on") : t("watches.ops.off")}
                  </button>
                </ActionForm>
              </li>
            );
          })}
        </ul>
      )}
      {page.nextCursor ? (
        <a
          href={`/ops/watch-sources?cursor=${page.nextCursor}`}
          className="text-sm text-accent underline"
        >
          {t("watches.ops.more")}
        </a>
      ) : null}
      <section className="space-y-2" aria-labelledby="ops-watch-add">
        <h2 id="ops-watch-add" className="text-lg font-semibold">
          {t("watches.ops.add")}
        </h2>
        <p className="max-w-prose text-sm text-muted">{t("watches.ops.addHelp")}</p>
        <ActionForm
          action="ops-watch-source-add"
          className="grid gap-3 sm:grid-cols-2"
          testId="ops-watch-add"
          guard
        >
          <label className="space-y-1">
            <span className="block text-sm">{t("watches.url")}</span>
            <input name="url" type="url" required maxLength={500} className={inputClass} />
          </label>
          <label className="space-y-1">
            <span className="block text-sm">{t("watches.ops.country")}</span>
            <select name="country" defaultValue="SE" className={inputClass}>
              {COUNTRIES.map((c) => (
                <option key={c} value={c}>
                  {countries.of(c) ?? c}
                </option>
              ))}
              <option value="">{t("watches.ops.anyCountry")}</option>
            </select>
          </label>
          {(["sv", "en", "nb"] as const).map((l) => (
            <label key={l} className="space-y-1">
              <span className="block text-sm">
                {t(`watches.ops.name${l === "sv" ? "Sv" : l === "en" ? "En" : "Nb"}`)}
              </span>
              <input name={`name.${l}`} required maxLength={200} className={inputClass} />
            </label>
          ))}
          <div className="sm:col-span-2">
            <button type="submit" className={buttonClass}>
              {t("watches.ops.add")}
            </button>
          </div>
        </ActionForm>
      </section>
    </div>
  );
}
