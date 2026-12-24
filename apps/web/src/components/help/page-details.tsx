// SPDX-License-Identifier: AGPL-3.0-only
// Around a help page's text (P3.14): what one must be allowed to do, the
// contents, what to read next and when it was last changed.
import { helpAddress, type HelpPage } from "@laganda/help";
import { translate } from "@laganda/i18n";
import { formatDateTime } from "@laganda/ui";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

/** Contents only where there is something to choose between. */
const CONTENTS_FROM = 3;

export async function HelpPageDetails({ page, children }: { page: HelpPage; children: ReactNode }) {
  const t = await getTranslations();
  const sections = page.blocks.flatMap((b) =>
    b.type === "heading" && b.level === 2 && b.section
      ? [
          {
            id: b.section,
            title: b.children.map((c) => (c.type === "text" ? c.text : "")).join(""),
          },
        ]
      : [],
  );
  return (
    <>
      {page.permissions.length > 0 ? (
        <aside
          className="space-y-1 rounded-md border border-border bg-surface px-4 py-3"
          data-testid="help-permissions"
        >
          <p>{t("help.permissions", { count: page.permissions.length })}</p>
          <ul className="list-disc pl-6 font-semibold">
            {page.permissions.map((p) => (
              <li key={p.id}>{p.name}</li>
            ))}
          </ul>
          <p className="text-sm">
            {t("help.permissionsWho", {
              permission: translate(
                page.locale,
                "permissionCatalogue.permissions.club_roles_manage.name",
              ),
            })}
          </p>
        </aside>
      ) : null}
      {sections.length >= CONTENTS_FROM ? (
        <nav aria-labelledby="help-contents" className="print:hidden" data-testid="help-contents">
          <p id="help-contents" className="font-semibold">
            {t("help.contents")}
          </p>
          <ul>
            {sections.map((s) => (
              <li key={s.id}>
                <a
                  href={`#${s.id}`}
                  className="inline-flex min-h-8 items-center text-accent underline"
                >
                  {s.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
      {children}
      {page.related.length > 0 ? (
        <section
          aria-labelledby="help-related"
          className="space-y-1 border-t border-border pt-4 print:hidden"
          data-testid="help-related"
        >
          <h2 id="help-related" className="text-lg font-semibold">
            {t("help.related")}
          </h2>
          <ul>
            {page.related.map((r) => (
              <li key={r.id}>
                <a
                  href={helpAddress(page.locale, r.id)}
                  className="inline-flex min-h-11 items-center text-lg text-accent underline"
                >
                  {r.title}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="text-sm text-muted">
        {t("help.updated", {
          date: formatDateTime(`${page.updated}T00:00:00Z`, {
            locale: page.locale,
            timeZone: "UTC",
            dateStyle: "long",
          }),
        })}
      </p>
    </>
  );
}
