// SPDX-License-Identifier: AGPL-3.0-only
// "Här syns du" (P3.11 part B, ADR 0077, decision 18): where I and those I
// am a guardian of are on clubs' public pages, each with a button that takes
// it away at once, whatever anyone else thinks of it.
import { formatDateTime, personLabel } from "@laganda/ui";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { getMyAppearances } from "../server/data.ts";
import { ActionForm, secondaryButtonClass } from "./action-form.tsx";
import { Notice } from "./form-error.tsx";

export async function Appearances({
  meId,
  cursor,
  removed,
}: {
  meId: string;
  cursor: string | null;
  removed: boolean;
}) {
  const [t, tAll, locale, timeZone, shown] = await Promise.all([
    getTranslations("publicPosts.appearances"),
    getTranslations(),
    getLocale(),
    getTimeZone(),
    getMyAppearances(cursor),
  ]);
  const who = (person: (typeof shown.items)[number]["person"]) =>
    person.id === meId ? tAll("privacy.me") : personLabel(person);
  return (
    <section className="space-y-3" aria-labelledby="appearances" data-testid="appearances">
      <h2 id="appearances" className="text-xl font-semibold">
        {t("title")}
      </h2>
      <p className="text-sm text-muted">{t("intro")}</p>
      {removed ? <Notice>{t("removed")}</Notice> : null}
      {shown.items.length === 0 && shown.squads.length === 0 ? (
        <p className="text-sm text-muted">{t("none")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border px-4">
          {shown.squads.map((s) => (
            <li key={`${s.person.id}:${s.path}`} className="space-y-1 py-3">
              <p>
                <span className="font-medium">{who(s.person)}</span>{" "}
                <a href={s.path} className="text-accent underline">
                  {s.group}
                </a>
                <span className="text-sm text-muted"> · {s.club.name}</span>
              </p>
              <p className="text-sm">{t("squad")}</p>
            </li>
          ))}
          {shown.items.map((a) => (
            <li
              key={a.id}
              className="flex flex-wrap items-center gap-3 py-3"
              data-testid="appearance"
              data-kind={a.kind}
            >
              <div className="min-w-0 flex-1">
                <p className="break-words">
                  <span className="font-medium">{who(a.person)}</span>{" "}
                  {a.path ? (
                    <a href={a.path} className="text-accent underline">
                      {a.title}
                    </a>
                  ) : (
                    a.title
                  )}
                </p>
                <p className="text-sm text-muted">
                  {[
                    t(`kinds.${a.kind}`),
                    a.group ?? a.club.name,
                    a.path && a.publishedAt
                      ? formatDateTime(a.publishedAt, { locale, timeZone, dateStyle: "medium" })
                      : t("notShown"),
                  ].join(" · ")}
                </p>
              </div>
              <ActionForm action="public-appearance-remove" back="/me/privacy">
                <input type="hidden" name="appearanceId" value={a.id} />
                <button
                  type="submit"
                  className={secondaryButtonClass}
                  data-testid="appearance-remove"
                >
                  {t(`remove.${a.kind}`)}
                </button>
              </ActionForm>
            </li>
          ))}
        </ul>
      )}
      {shown.nextCursor ? (
        <p>
          <a
            href={`/me/privacy?appearances=${shown.nextCursor}#appearances`}
            className="text-accent underline"
          >
            {t("more")}
          </a>
        </p>
      ) : null}
    </section>
  );
}
