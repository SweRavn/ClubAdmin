// SPDX-License-Identifier: AGPL-3.0-only
// An email that this installation does not send (a test server, ADR 0075; or
// no mail server): says so where it was asked for, and offers the link the
// email would have had. The link works only with the invited address.
import type { MailDelivery, UndeliveredEmail } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { requireSession } from "../server/data.ts";
import { loadUndelivered } from "../server/undelivered.ts";
import { CopyButton } from "./copy-button.tsx";

export async function EmailNotSent({
  email,
  delivery,
  url,
}: {
  email: string;
  delivery: MailDelivery | null | undefined;
  url: string | null | undefined;
}) {
  if (delivery !== "withheld" && delivery !== "off") return null;
  const t = await getTranslations();
  return (
    <div
      className="w-full basis-full space-y-2 rounded-md border border-accent bg-accent-soft p-3 text-sm"
      data-testid="email-not-sent"
    >
      <p>{t(url ? `mailDelivery.${delivery}` : `mailDelivery.${delivery}NoLink`, { email })}</p>
      {url ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <output
              aria-label={t("mailDelivery.link")}
              className="min-w-0 flex-1 rounded-md bg-bg px-3 py-2 font-mono break-all"
              data-testid="undelivered-link"
            >
              {url}
            </output>
            <CopyButton text={url} label={t("invitations.copy")} done={t("invitations.copied")} />
          </div>
          <p className="text-muted">{t("mailDelivery.onlyThatAddress")}</p>
        </>
      ) : null}
    </div>
  );
}

export function EmailsNotSent({ emails }: { emails: readonly UndeliveredEmail[] }) {
  if (emails.length === 0) return null;
  return (
    <div role="status" className="space-y-2" data-testid="undelivered-emails">
      {emails.map((e) => (
        <EmailNotSent key={e.email} {...e} />
      ))}
    </div>
  );
}

/** Those of the action that led to this page (`?undelivered=1`). */
export async function UndeliveredEmails({ flag }: { flag: string | string[] | undefined }) {
  if (!flag) return null;
  const session = await requireSession();
  return <EmailsNotSent emails={await loadUndelivered(session.id)} />;
}
