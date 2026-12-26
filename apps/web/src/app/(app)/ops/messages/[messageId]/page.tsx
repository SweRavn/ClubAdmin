// SPDX-License-Identifier: AGPL-3.0-only
// One message to the clubs (P3.26 part C). Before it is sent: the text, the
// chosen clubs, who gets it (counted by the worker), the preview in each
// language, and a button that says how many it goes to. After: how many have
// read it, and the clubs where nobody has confirmed. Never who.
import { PLATFORM_MESSAGE_LOCALES, type PlatformMessage } from "@laganda/shared";
import { BackLink, LinkButton } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { Markdown } from "../../../../../components/markdown.tsx";
import { one, opsFormats, ReasonField } from "../../../../../components/ops.tsx";
import { languageNames, MessageFields } from "../../../../../components/ops-messages.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { RefreshWhile } from "../../../../../components/refresh-while.tsx";
import {
  findOpsMessageClubs,
  getOpsMessage,
  getOpsMessageUnconfirmed,
} from "../../../../../server/data.ts";

/** What an action answers with (ops-actions.ts). */
const DONE = ["saved", "clubs", "sending", "awaiting_approval"] as const;

type Query = Record<string, string | string[] | undefined>;
type Props = { params: Promise<{ messageId: string }>; searchParams: Promise<Query> };

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.messages.title") };
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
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

/** The clubs a draft goes to: found by name, added and taken out one at a time. */
async function ChosenClubs({ message, q }: { message: PlatformMessage; q: string }) {
  const t = await getTranslations("ops.messages.chosen");
  const chosen = message.chosenClubs;
  const found = q.length > 1 ? ((await findOpsMessageClubs(q))?.items ?? []) : null;
  const ids = chosen.map((c) => c.id).join(",");
  const fields = (
    <>
      <input type="hidden" name="messageId" value={message.id} />
      <input type="hidden" name="clubIds" value={ids} />
    </>
  );
  return (
    <Section id="ops-message-clubs" title={t("title")}>
      {chosen.length === 0 ? (
        <p className="text-sm text-muted">{t("none")}</p>
      ) : (
        <ActionForm action="ops-message-clubs">
          {fields}
          <ul className="flex flex-wrap gap-2">
            {chosen.map((c) => (
              <li key={c.id}>
                <button
                  type="submit"
                  name="remove"
                  value={c.id}
                  aria-label={t("remove", { name: c.name })}
                  className={secondaryButtonClass}
                >
                  {c.name} <span aria-hidden="true">×</span>
                </button>
              </li>
            ))}
          </ul>
        </ActionForm>
      )}
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="block text-sm">
          {t("search")}
          <input
            name="q"
            type="search"
            defaultValue={q}
            minLength={2}
            maxLength={80}
            className={inputClass}
          />
        </label>
        <button type="submit" className={secondaryButtonClass}>
          {t("find")}
        </button>
      </form>
      {found?.length === 0 ? <p className="text-sm text-muted">{t("noHits")}</p> : null}
      {found && found.length > 0 ? (
        <ActionForm action="ops-message-clubs">
          {fields}
          <ul className="space-y-1" data-testid="ops-message-club-hits">
            {found
              .filter((c) => !chosen.some((x) => x.id === c.id))
              .map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-3 text-sm">
                  <span id={`club-${c.id}`}>{c.name}</span>
                  <button
                    type="submit"
                    name="add"
                    value={c.id}
                    aria-describedby={`club-${c.id}`}
                    className={secondaryButtonClass}
                  >
                    {t("add")}
                  </button>
                </li>
              ))}
          </ul>
        </ActionForm>
      ) : null}
    </Section>
  );
}

/** As the readers get it, in each language that is written. */
async function Preview({ message }: { message: PlatformMessage }) {
  const [t, language] = await Promise.all([getTranslations("ops.messages"), languageNames()]);
  const written = PLATFORM_MESSAGE_LOCALES.filter((l) => message.texts[l]);
  return Promise.all(
    written.map(async (locale) => {
      const text = message.texts[locale]!;
      const notice = await getTranslations({ locale, namespace: "notify.platform.message" });
      return (
        <Section
          key={locale}
          id={`ops-message-preview-${locale}`}
          title={t("preview", { language: language(locale) })}
        >
          <div lang={locale} className="max-w-prose space-y-2">
            <p className="text-sm text-muted">
              {t("from", { heading: notice(`${message.kind}.title`), title: text.title })}
            </p>
            <p className="font-semibold">{text.title}</p>
            <Markdown source={text.body} />
          </div>
        </Section>
      );
    }),
  );
}

/** How many get it, and the button that says so again. */
async function SendSection({ message }: { message: PlatformMessage }) {
  const [t, language, locale] = await Promise.all([
    getTranslations("ops.messages"),
    languageNames(),
    getLocale(),
  ]);
  const { counted } = message;
  if (!counted) {
    return (
      <Section id="ops-message-send" title={t("who.title")}>
        <p className="text-sm" role="status">
          {t("who.counting")}
        </p>
        <RefreshWhile />
      </Section>
    );
  }
  const waiting = message.status === "awaiting_approval";
  const ready = counted.people > 0 && message.missingLocales.length === 0;
  const list = new Intl.ListFormat(locale);
  return (
    <Section id="ops-message-send" title={t("who.title")}>
      <p data-testid="ops-message-count">
        {counted.people === 0
          ? t("who.nobody")
          : t("who.count", { people: counted.people, clubs: counted.clubs })}
      </p>
      {message.missingLocales.length > 0 ? (
        <p role="status" className="rounded-md bg-protected-soft px-3 py-2 text-sm">
          {t("who.missing", { languages: list.format(message.missingLocales.map(language)) })}
        </p>
      ) : null}
      {waiting ? (
        <p className="max-w-prose text-sm">
          {message.sentBy ? `${t("result.by", { operator: message.sentBy })} ` : ""}
          {t("send.waiting")}
        </p>
      ) : null}
      {ready && (!waiting || message.mayApprove) ? (
        <ActionForm
          action={waiting ? "ops-message-approve" : "ops-message-send"}
          className="max-w-prose space-y-3"
        >
          <input type="hidden" name="messageId" value={message.id} />
          <input type="hidden" name="version" value={message.version} />
          <input type="hidden" name="clubs" value={counted.clubs} />
          <input type="hidden" name="people" value={counted.people} />
          <p className="text-sm">{t("send.intro")}</p>
          {message.audience === "members" && !waiting ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="concernsMembers" value="on" required />
              {t("send.concerns")}
            </label>
          ) : null}
          {message.needsApproval && !waiting ? (
            <p className="text-sm">{t("send.needsApproval")}</p>
          ) : null}
          <ReasonField />
          <button type="submit" className={buttonClass}>
            {message.needsApproval && !waiting
              ? t("send.ask")
              : t(waiting ? "send.approve" : "send.send", {
                  people: counted.people,
                  clubs: counted.clubs,
                })}
          </button>
        </ActionForm>
      ) : null}
    </Section>
  );
}

async function Results({ message, query }: { message: PlatformMessage; query: Query }) {
  const security = message.kind === "security";
  const [t, format, unconfirmed] = await Promise.all([
    getTranslations("ops"),
    opsFormats(),
    security ? getOpsMessageUnconfirmed(message.id, one(query.cursor) || null) : null,
  ]);
  const { results } = message;
  return (
    <>
      <Section id="ops-message-results" title={t("messages.result.title")}>
        {message.status === "sending" ? <RefreshWhile /> : null}
        <p>
          {message.status === "sending"
            ? t("messages.result.sending", { clubs: results.clubs })
            : t("messages.result.sent", {
                when: format.time(message.sentAt!),
                clubs: results.clubs,
              })}
        </p>
        {message.audience === "managers" ? (
          <p>
            {t("messages.result.read", {
              read: format.number(results.read),
              people: format.number(results.people),
            })}
          </p>
        ) : null}
        {security ? (
          <p data-testid="ops-message-confirmed">
            {t("messages.result.confirmed", {
              confirmed: format.number(results.confirmedClubs),
              clubs: format.number(results.clubs),
            })}
          </p>
        ) : null}
        <p className="text-sm text-muted">
          {message.sentBy ? t("messages.result.by", { operator: message.sentBy }) : null}{" "}
          {message.approvedBy
            ? t("messages.result.approvedBy", { operator: message.approvedBy })
            : null}
        </p>
      </Section>
      {unconfirmed ? (
        <Section id="ops-message-unconfirmed" title={t("messages.unconfirmed.title")}>
          {unconfirmed.items.length === 0 ? (
            <p>{t("messages.unconfirmed.none")}</p>
          ) : (
            <>
              <p className="max-w-prose text-sm text-muted">{t("messages.unconfirmed.intro")}</p>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-muted">
                    <tr>
                      <th className="py-2 pr-3">{t("messages.unconfirmed.club")}</th>
                      <th className="py-2 pr-3 text-right">{t("messages.unconfirmed.managers")}</th>
                      <th className="py-2 pr-3 text-right">{t("messages.unconfirmed.read")}</th>
                      <th className="py-2">{t("messages.unconfirmed.reminded")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {unconfirmed.items.map((c) => (
                      <tr key={c.id} data-testid="ops-unconfirmed-club">
                        <td className="py-2 pr-3">{c.name}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {format.number(c.recipients)}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {format.number(c.read)}
                        </td>
                        <td className="py-2">
                          {c.remindedAt
                            ? format.time(c.remindedAt)
                            : t("messages.unconfirmed.notYet")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {unconfirmed.nextCursor ? (
                <LinkButton href={`/ops/messages/${message.id}?cursor=${unconfirmed.nextCursor}`}>
                  {t("more")}
                </LinkButton>
              ) : null}
            </>
          )}
        </Section>
      ) : null}
    </>
  );
}

export default async function OpsMessagePage({ params, searchParams }: Props) {
  const [{ messageId }, query] = await Promise.all([params, searchParams]);
  const [t, message] = await Promise.all([
    getTranslations("ops.messages"),
    getOpsMessage(messageId),
  ]);
  if (!message) forbidden();
  const done = DONE.find((d) => d === one(query.done));
  const unsent = message.sentAt === null;
  return (
    <div className="space-y-6" data-testid="ops-message-page">
      <BackLink href="/ops/messages">{t("title")}</BackLink>
      <PageHeading helpTopic="ops.message">
        {t(`kinds.${message.kind}`)}{" "}
        <span className="text-base text-muted">{t(`statuses.${message.status}`)}</span>
      </PageHeading>
      <FormError code={query.error} />
      {done ? <Notice>{t(`done.${done}`)}</Notice> : null}
      {unsent ? (
        <>
          <ActionForm action="ops-message-save" guard className="max-w-prose space-y-5">
            <input type="hidden" name="messageId" value={message.id} />
            <MessageFields message={message} texts={message.texts} />
            <button type="submit" className={buttonClass}>
              {t("form.save")}
            </button>
          </ActionForm>
          {message.allClubs ? null : <ChosenClubs message={message} q={one(query.q).trim()} />}
          <Preview message={message} />
          <SendSection message={message} />
          <ActionForm action="ops-message-delete" back="/ops/messages">
            <input type="hidden" name="messageId" value={message.id} />
            <button type="submit" className={secondaryButtonClass}>
              {t("form.remove")}
            </button>
          </ActionForm>
        </>
      ) : (
        <>
          <Results message={message} query={query} />
          <Preview message={message} />
        </>
      )}
    </div>
  );
}
