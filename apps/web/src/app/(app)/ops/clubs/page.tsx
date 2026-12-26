// SPDX-License-Identifier: AGPL-3.0-only
// The clubs for operators (P3.26 part B): by name, state and last night's
// numbers, newest first. Nothing about members.
import { enumKey } from "@laganda/i18n";
import { CLUB_ACCESS_STATES, isUuid } from "@laganda/shared";
import { GoLink, LinkButton } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { inputClass, secondaryButtonClass } from "../../../../components/action-form.tsx";
import { one, opsFormats, type OpsPageProps } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getOpsClubs } from "../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.clubs.title") };
}

export default async function OpsClubsPage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const filter = new URLSearchParams();
  const q = one(query.q).slice(0, 80);
  const state = one(query.accessState);
  const noManager = one(query.noManager) === "1";
  if (q) filter.set("q", q);
  if ((CLUB_ACCESS_STATES as readonly string[]).includes(state)) filter.set("accessState", state);
  const invited = one(query.invited) === "1";
  if (invited) filter.set("invited", "1");
  if (noManager) filter.set("noManager", "1");
  const next = new URLSearchParams(filter);
  if (isUuid(one(query.cursor))) filter.set("cursor", one(query.cursor));
  const [t, format, page] = await Promise.all([
    getTranslations(),
    opsFormats(),
    getOpsClubs(filter.toString()),
  ]);
  if (!page) forbidden();
  if (page.nextCursor) next.set("cursor", page.nextCursor);
  return (
    <div className="space-y-4" data-testid="ops-clubs">
      <PageHeading helpTopic="ops.clubs">{t("ops.clubs.title")}</PageHeading>
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="space-y-1">
          <span className="block text-sm">{t("ops.clubs.search")}</span>
          <input name="q" type="search" defaultValue={q} maxLength={80} className={inputClass} />
        </label>
        <label className="space-y-1">
          <span className="block text-sm">{t("ops.clubs.state")}</span>
          <select name="accessState" defaultValue={state} className={inputClass}>
            <option value="">{t("ops.clubs.allStates")}</option>
            {CLUB_ACCESS_STATES.map((s) => (
              <option key={s} value={s}>
                {t(enumKey("ops.accessStates", s))}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 py-2 text-sm">
          <input type="checkbox" name="noManager" value="1" defaultChecked={noManager} />
          {t("ops.clubs.noManager")}
        </label>
        <label className="flex items-center gap-2 py-2 text-sm">
          <input type="checkbox" name="invited" value="1" defaultChecked={invited} />
          {t("ops.clubs.invited")}
        </label>
        <button type="submit" className={secondaryButtonClass}>
          {t("ops.clubs.show")}
        </button>
      </form>
      {page.items.length === 0 ? (
        <p className="text-muted">{t("ops.clubs.empty")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-muted">
              <tr>
                <th className="py-2 pr-3">{t("ops.clubs.club")}</th>
                <th className="py-2 pr-3">{t("ops.clubs.state")}</th>
                <th className="py-2 pr-3 text-right">{t("ops.clubs.members")}</th>
                <th className="py-2 pr-3 text-right">{t("ops.clubs.managers")}</th>
                <th className="py-2 pr-3 text-right">{t("ops.clubs.storage")}</th>
                <th className="py-2">{t("ops.clubs.since")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {page.items.map((c) => (
                <tr key={c.id} data-testid="ops-club">
                  <td className="py-2 pr-3">
                    <GoLink href={`/ops/clubs/${c.id}`}>{c.name}</GoLink>{" "}
                    <span className="text-muted">{c.country}</span>
                  </td>
                  <td className="py-2 pr-3">{t(enumKey("ops.accessStates", c.accessState))}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {c.numbers ? format.number(c.numbers.members) : "–"}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {c.numbers ? format.number(c.numbers.managers) : "–"}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {c.numbers ? format.size(c.numbers.storageBytes) : "–"}
                  </td>
                  <td className="py-2">{format.day(c.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted">{t("ops.clubs.nightly")}</p>
      {page.nextCursor ? (
        <LinkButton href={`/ops/clubs?${next.toString()}`}>{t("ops.more")}</LinkButton>
      ) : null}
    </div>
  );
}
