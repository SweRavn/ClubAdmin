// SPDX-License-Identifier: AGPL-3.0-only
// The operators' suspicious address ranges (S.1 part B, ADR 0018): sign-up
// and joining requests from them always meet a challenge.
import { SUSPICIOUS_NETWORK_LIMITS } from "@clubadmin/shared";
import { forbidden } from "next/navigation";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { getSuspiciousNetworks } from "../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await getTranslations())("suspiciousNetworks.title") };
}

export default async function SuspiciousNetworksPage({ searchParams }: Props) {
  const [query, t, locale, timeZone] = await Promise.all([
    searchParams,
    getTranslations(),
    getLocale(),
    getTimeZone(),
  ]);
  const page = await getSuspiciousNetworks(typeof query.cursor === "string" ? query.cursor : null);
  if (!page) forbidden();
  const day = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone });
  return (
    <div className="space-y-6" data-testid="suspicious-networks">
      <div>
        <h1 className="text-2xl font-semibold">{t("suspiciousNetworks.title")}</h1>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("suspiciousNetworks.intro")}</p>
      </div>
      <FormError code={query.error} />
      {query.added ? <Notice>{t("suspiciousNetworks.added")}</Notice> : null}
      {page.items.length === 0 ? (
        <p className="text-muted">{t("suspiciousNetworks.empty")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {page.items.map((n) => (
            <li
              key={n.id}
              className="flex flex-wrap items-center gap-3 p-3"
              data-testid="suspicious-network"
            >
              <div className="min-w-0 flex-1">
                <p className="font-medium">{n.network}</p>
                <p className="text-sm text-muted">
                  {t("suspiciousNetworks.until", { date: day.format(new Date(n.expiresAt)) })}
                  {n.note ? ` · ${n.note}` : ""}
                </p>
              </div>
              <ActionForm action="ops-suspicious-network-remove">
                <input type="hidden" name="networkId" value={n.id} />
                <button
                  type="submit"
                  className={secondaryButtonClass}
                  aria-label={t("suspiciousNetworks.remove", { network: n.network })}
                >
                  {t("suspiciousNetworks.removeShort")}
                </button>
              </ActionForm>
            </li>
          ))}
        </ul>
      )}
      {page.nextCursor ? (
        <a
          href={`/ops/suspicious-networks?cursor=${page.nextCursor}`}
          className="text-sm text-accent underline"
        >
          {t("suspiciousNetworks.more")}
        </a>
      ) : null}
      <ActionForm
        action="ops-suspicious-network-add"
        className="grid gap-3 sm:grid-cols-2"
        testId="suspicious-network-add"
        guard
      >
        <label className="space-y-1">
          <span className="block text-sm">{t("suspiciousNetworks.network")}</span>
          <input name="network" required maxLength={50} className={inputClass} />
          <span className="block text-xs text-muted">{t("suspiciousNetworks.networkHelp")}</span>
        </label>
        <label className="space-y-1">
          <span className="block text-sm">{t("suspiciousNetworks.days")}</span>
          <input
            name="days"
            type="number"
            min={1}
            max={SUSPICIOUS_NETWORK_LIMITS.days}
            defaultValue={30}
            required
            className={inputClass}
          />
        </label>
        <label className="space-y-1 sm:col-span-2">
          <span className="block text-sm">{t("suspiciousNetworks.note")}</span>
          <input name="note" maxLength={SUSPICIOUS_NETWORK_LIMITS.note} className={inputClass} />
          <span className="block text-xs text-muted">{t("suspiciousNetworks.noteHelp")}</span>
        </label>
        <div className="sm:col-span-2">
          <button type="submit" className={buttonClass}>
            {t("suspiciousNetworks.add")}
          </button>
        </div>
      </ActionForm>
    </div>
  );
}
