// SPDX-License-Identifier: AGPL-3.0-only
// The "?" (P3.14): a short text on the spot and a link to the help page's
// section. The browser's own popover does all of it (opening, Escape,
// closing by a tap beside it, focus), so it costs no JavaScript and works
// without any. A browser without popovers shows the text and the link
// where they stand. Position: globals.css, ".ca-help".
//
// Beside a heading through PageHeading; for a field or a notice, put it
// after the label, never inside it (a tap on a label chooses the field).
import { HELP_TOPICS, helpAddress, type HelpTopic } from "@laganda/help";
import { secondaryButtonClass, TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

export async function HelpButton({
  topic,
  about,
}: {
  topic: HelpTopic;
  /** What it explains, for a field (a translated text); without it: the page. */
  about?: string;
}) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const { page, section } = HELP_TOPICS[topic];
  const id = `help-${topic.replace(".", "-")}`;
  const name = about ? t("help.button.about", { about }) : t("help.button.page");
  return (
    <span className="ca-help print:hidden" data-testid="help">
      <button
        type="button"
        popoverTarget={id}
        aria-label={name}
        className="ca-help-button -my-1.5 inline-flex h-11 w-11 shrink-0 items-center justify-center"
        data-testid="help-button"
        data-help-topic={topic}
      >
        <span
          aria-hidden="true"
          className="flex h-6 w-6 items-center justify-center rounded-full border border-muted text-sm font-semibold text-muted"
        >
          ?
        </span>
      </button>
      <span
        id={id}
        popover="auto"
        role="dialog"
        aria-label={name}
        className="ca-help-text border-border bg-raised text-base font-normal text-fg"
        data-testid="help-text"
      >
        <span className="block">{t(`helpTopics.${topic}`)}</span>
        <span className="mt-3 flex items-center justify-between gap-4">
          <TextLink
            href={helpAddress(locale, page, section)}
            className="inline-flex min-h-11 items-center"
            data-testid="help-more"
          >
            {t("help.more")}
          </TextLink>
          <button
            type="button"
            popoverTarget={id}
            popoverTargetAction="hide"
            className={secondaryButtonClass}
            data-testid="help-close"
          >
            {t("help.close")}
          </button>
        </span>
      </span>
    </span>
  );
}
