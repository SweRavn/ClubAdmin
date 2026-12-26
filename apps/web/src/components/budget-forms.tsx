// SPDX-License-Identifier: AGPL-3.0-only
// Parts of the budget's forms used on the version's page and on a meeting's
// agenda (P3.10): who adopted it, which papers to make, and the papers.
import { enumKey } from "@laganda/i18n";
import { ADOPTION_BODIES, type AdoptionBody, BUDGET_PAPER_KINDS } from "@laganda/shared";
import { LinkButton, TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { getBudgetPapers } from "../server/data.ts";
import { ActionForm, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { downloadHref } from "./documents.tsx";

export async function AdoptionBodies({ chosen }: { chosen: AdoptionBody }) {
  const t = await getTranslations();
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium">{t("budgets.adopt.body")}</span>
      <select name="body" defaultValue={chosen} className={inputClass}>
        {ADOPTION_BODIES.map((b) => (
          <option key={b} value={b}>
            {t(enumKey("budgets.bodies", b))}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Which papers to make, for a meeting given or chosen. */
export async function PapersForm({
  clubId,
  versionId,
  meeting,
  meetings,
}: {
  clubId: string;
  versionId: string;
  /** `event:<id>` or `activity:<id>`. */
  meeting?: string;
  meetings?: readonly { value: string; label: string }[];
}) {
  const t = await getTranslations();
  return (
    <ActionForm action="budget-papers" className="mt-2 max-w-lg space-y-3" testId="papers-form">
      <input type="hidden" name="clubId" value={clubId} />
      <input type="hidden" name="versionId" value={versionId} />
      {meeting ? (
        <input type="hidden" name="meeting" value={meeting} />
      ) : (
        <label className="block space-y-1">
          <span className="text-sm font-medium">{t("budgets.papers.meeting")}</span>
          <select name="meeting" required defaultValue="" className={inputClass}>
            <option value="">{t("budgets.papers.chooseMeeting")}</option>
            {(meetings ?? []).map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">{t("budgets.papers.which")}</legend>
        {BUDGET_PAPER_KINDS.map((kind) => (
          <label key={kind} className="flex min-h-9 items-center gap-2 text-sm">
            <input type="checkbox" name="kind" value={kind} defaultChecked={kind === "proposal"} />
            {t(enumKey("budgets.papers.kinds", kind))}
          </label>
        ))}
      </fieldset>
      <label className="flex min-h-9 items-center gap-2 text-sm">
        <input type="checkbox" name="includeTeams" value="true" defaultChecked />
        {t("budgets.papers.includeTeams")}
      </label>
      <button type="submit" className={secondaryButtonClass}>
        {t("budgets.papers.submit")}
      </button>
    </ActionForm>
  );
}

/** A version's papers (one meeting's, when given), each to open once it is made. */
export async function BudgetPapers({
  clubId,
  versionId,
  meetingId,
}: {
  clubId: string;
  versionId: string;
  meetingId?: string;
}) {
  const [t, list] = await Promise.all([getTranslations(), getBudgetPapers(clubId, versionId)]);
  const papers = meetingId ? list.items.filter((p) => p.meeting?.id === meetingId) : list.items;
  if (papers.length === 0) return null;
  return (
    <ul className="space-y-1 text-sm" data-testid="budget-papers">
      {papers.map((p) => (
        <li key={p.id} data-ready={p.renderedAt ? "true" : "false"}>
          {p.renderedAt ? (
            <>
              <TextLink href={`/clubs/${clubId}/documents/${p.documentId}`}>
                {p.documentName}
              </TextLink>{" "}
              (
              <LinkButton href={downloadHref(clubId, p.documentId)}>
                {t("budgets.papers.open")}
              </LinkButton>
              )
            </>
          ) : (
            <>
              {p.documentName} – {t("budgets.papers.making")}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
