// SPDX-License-Identifier: AGPL-3.0-only
// Support cases (P3.26 part D), shared by the club's pages and the
// operators': the messages, and what giving access opens. What was written is
// shown as text only: no links, no markup, whoever wrote it.
import { SUPPORT_ACCESS_HOURS, type SupportCase } from "@laganda/shared";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { opsFormats } from "./ops.tsx";

export function SupportSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="space-y-3 rounded-lg border border-border p-4"
      data-testid={id}
    >
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Something a person wrote, exactly as it was written. */
export function PlainText({ children }: { children: string }) {
  return <p className="whitespace-pre-wrap break-words">{children}</p>;
}

export async function SupportMessages({
  messages,
  us,
}: Pick<SupportCase, "messages"> & {
  /** The club's messages: "Your club" for the club, "The club" for operators. */
  us: string;
}) {
  const [t, format] = await Promise.all([getTranslations("support"), opsFormats()]);
  return (
    <ol className="max-w-prose space-y-3" data-testid="support-messages">
      {messages.map((m) => (
        <li
          key={m.id}
          className={`rounded-lg border border-border p-3 ${m.fromSupport ? "bg-raised" : ""}`}
          data-from={m.fromSupport ? "support" : "club"}
        >
          <p className="text-sm text-muted">
            {m.fromSupport ? t("case.support") : us} · {format.time(m.at)}
          </p>
          <PlainText>{m.body ?? t("untitled")}</PlainText>
        </li>
      ))}
    </ol>
  );
}

/** What the support may read with access, and what never. */
export async function SupportAccessText() {
  const t = await getTranslations("support.access");
  return (
    <div className="max-w-prose space-y-2 text-sm">
      <p>{t("intro")}</p>
      <ul className="list-disc space-y-1 pl-6">
        <li>{t("opens")}</li>
        <li>{t("never")}</li>
        <li>{t("log")}</li>
      </ul>
    </div>
  );
}

/** For how long. `none` first and chosen: access is off until somebody gives it. */
export async function SupportHours({ none }: { none: boolean }) {
  const t = await getTranslations("support.access");
  return (
    <fieldset>
      <legend className="text-sm font-medium">{t("length")}</legend>
      <div className="flex flex-wrap gap-x-6">
        {[...(none ? [0] : []), ...SUPPORT_ACCESS_HOURS].map((hours, i) => (
          <label key={hours} className="inline-flex min-h-11 items-center gap-2">
            <input type="radio" name="hours" value={hours} defaultChecked={i === 0} required />
            {hours === 0 ? t("none") : t("hours", { count: hours })}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
