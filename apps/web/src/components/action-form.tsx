// SPDX-License-Identifier: AGPL-3.0-only
// A form posting to one of the form actions (server/actions.ts), with the
// CSRF token and where to come back to. Works without client JavaScript;
// with it, the change happens in place without reloading the page
// (EnhancedForm, ADR 0055).
import { enumKey } from "@laganda/i18n";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

export { buttonClass, secondaryButtonClass } from "@laganda/ui/look";

import { currentPath, requireSession } from "../server/data.ts";
import { EDIT_ACTIONS } from "../server/edit-forms.ts";
import { SECOND_FACTOR_ACTIONS } from "../server/second-factor-actions.ts";
import { EnhancedForm } from "./enhanced-form.tsx";
import { fieldCodesOf } from "./field-errors.ts";
import { SecondFactorNotice } from "./second-factor-notice.tsx";

export async function ActionForm({
  action,
  children,
  back,
  className,
  testId,
  guard,
  draft,
  multipart,
  id,
  to,
}: {
  action: string;
  children: ReactNode;
  /** Where to return (default: the current page, without its error). */
  back?: string;
  className?: string;
  testId?: string;
  /**
   * Ask before leaving the page with unsaved changes (P2.7b): forms where
   * more than one field is typed (an event, an activity, a role).
   */
  guard?: boolean;
  /**
   * Also keep what was typed as a draft in this browser under this name
   * (a new event), offered again when the form is opened. Implies guard.
   */
  draft?: string;
  /** The form has file fields (sent as multipart/form-data). */
  multipart?: boolean;
  /** For buttons outside the form (`form="<id>"`). */
  id?: string;
  /**
   * The form's own route instead of `/actions/<action>` (P3.9: a claim with
   * its receipt files); it answers as the actions do.
   */
  to?: string;
}) {
  const [session, path, t, tAll] = await Promise.all([
    requireSession(),
    currentPath(),
    getTranslations("unsaved"),
    getTranslations(),
  ]);
  // What was wrong in this form when it came back (P2.7c): a message per field.
  const fieldErrors = fieldCodesOf(
    new URL(path, "https://internal.invalid").searchParams,
    action,
  ).map(({ name, code }) => {
    // Its own message (`fieldErrors.<code>`), else the form error's, else a general one.
    const own = enumKey("fieldErrors", code);
    const form = enumKey("joinErrors", code);
    const key =
      own !== "common.other" ? own : form !== "common.other" ? form : "fieldErrors.invalid";
    return { name, message: tAll(key) };
  });
  const url = new URL(back ?? path, "https://internal.invalid");
  for (const key of NOTICE_PARAMS) url.searchParams.delete(key);
  const guarded = Boolean(guard || draft);
  // Whether the save button rests until something is changed (ADR 0055, rule 10).
  const edits = EDIT_ACTIONS.has(action);
  return (
    <EnhancedForm
      action={to ?? `/actions/${action}`}
      csrf={session.record.csrf}
      back={`${url.pathname}${url.search}`}
      savedText={tAll(edits ? "forms.saved" : "forms.done")}
      // Only what the form has: a list with a form per row sends these for each.
      {...(className ? { className } : {})}
      {...(testId ? { testId } : {})}
      {...(multipart ? { multipart } : {})}
      {...(id ? { id } : {})}
      {...(edits ? { edits } : {})}
      {...(fieldErrors.length > 0 ? { fieldErrors } : {})}
      {...(guarded
        ? {
            guard: {
              question: t("question"),
              draftKept: draft ? t("draftKept") : null,
              stay: t("stay"),
              leave: t("leave"),
            },
          }
        : {})}
      {...(draft
        ? {
            draft: {
              // Per person: another person on this browser never sees it.
              key: `${session.record.personId}.${draft}`,
              messages: { found: t("draftFound"), resume: t("resume"), discard: t("discard") },
            },
          }
        : {})}
    >
      {!to && SECOND_FACTOR_ACTIONS.has(action) ? <SecondFactorNotice about={action} /> : null}
      {children}
    </EnhancedForm>
  );
}

/** Result flags the actions add to the return path (shown once as a notice). */
const NOTICE_PARAMS = [
  "undelivered",
  "error",
  "invalid",
  "fields",
  "booked",
  "removed",
  "created",
  "protection",
  "protectedChild",
  "decided",
  "requested",
  "updated",
  "added",
  "invited",
  "linked",
  "resent",
  "ended",
  "done",
  "accepted",
  "ownLogin",
  "merged",
  "undone",
  "saved",
  "refunded",
  "locked",
  "deleted",
  "uploaded",
  "answered",
  "stale",
  "told",
  "arrived",
  "rows",
  "draft",
  "qrows",
  "srows",
  "prows",
  "vrows",
  "owner",
  "member",
  "season",
  "archived",
  "adopted",
  "signed",
  "assembled",
  // Bookkeeping (P3.5).
  "enabled",
  "posted",
  "reversal",
  "closed",
  "reopened",
  "withdrawn",
  "imported",
  // Automations (P3.18).
  "tested",
  "confirmed",
  "submitted",
  // What saving a place's booking setup affects (P3.15).
  "affected",
  "sprows",
  "dtrows",
  // Paying claims and buying out duties (P3.9).
  "accountSaved",
  "accountRemoved",
  "claimPaid",
  "payoutPaid",
  "payoutCancelled",
  "boughtOut",
  "buyoutCancelled",
];

export const inputClass = "w-full rounded-md border border-border bg-bg px-3 py-2";
