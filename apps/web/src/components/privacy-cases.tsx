// SPDX-License-Identifier: AGPL-3.0-only
// What the pages of questions about personal data share (P3.31, ADR 0091):
// the conversation and the authority. What people write is shown as plain
// text: never as links or markup, whoever wrote it.
import type { PrivacyAuthority, PrivacyMessage } from "@laganda/shared";
import { formatDateTime, personLabel } from "@laganda/ui";
import { TextLink } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

/** Oldest first, whichever side the reader is on. */
export async function PrivacyMessages({
  messages,
  viewer,
}: {
  messages: readonly PrivacyMessage[];
  viewer: "asker" | "club";
}) {
  const [t, locale, timeZone] = await Promise.all([
    getTranslations("dataProtection"),
    getLocale(),
    getTimeZone(),
  ]);
  const who = (m: PrivacyMessage) =>
    m.from === "asker"
      ? t(viewer === "asker" ? "you" : "theAsker")
      : m.author
        ? t("contactNamed", { name: personLabel(m.author) })
        : t("theClub");
  return (
    <ol className="space-y-3" data-testid="privacy-messages">
      {[...messages].reverse().map((m) => (
        <li
          key={m.id}
          className={`rounded-lg border border-border px-4 py-3 ${m.from === "club" ? "bg-raised" : ""}`}
          data-from={m.from}
        >
          <p className="text-sm text-muted">
            {who(m)} ·{" "}
            {formatDateTime(m.createdAt, {
              locale,
              timeZone,
              dateStyle: "medium",
              timeStyle: "short",
            })}
            {m.emailed === null ? null : ` · ${t(m.emailed ? "emailed" : "emailWaits")}`}
          </p>
          <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{m.text}</p>
        </li>
      ))}
    </ol>
  );
}

/** Where to complain: the authority of the club's country. */
export async function AuthorityLine({ authority }: { authority: PrivacyAuthority }) {
  const t = await getTranslations("dataProtection");
  return (
    <p className="text-sm text-muted">
      {t("authority", { name: authority.name })}{" "}
      <TextLink href={authority.url} rel="noopener noreferrer">
        {authority.url.replace(/^https:\/\//, "")}
      </TextLink>
    </p>
  );
}
