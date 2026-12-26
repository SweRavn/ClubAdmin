// SPDX-License-Identifier: AGPL-3.0-only
// "Fråga om dina uppgifter" (P3.31 part A, ADR 0091): ask a club about one's
// own data or a child's one may act for, and read the answers. A member, a
// guardian and somebody with a role in the club may ask.
import { enumKey } from "@laganda/i18n";
import { isFullGuardianshipKind, PRIVACY_CASE_KINDS, PRIVACY_CASE_TEXT_MAX } from "@laganda/shared";
import { formatDateTime, personLabel, RoleBadge } from "@laganda/ui";
import { LinkButton, RowLink } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../../components/action-form.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getMyClubs, getMyPrivacyCases, getMyWards } from "../../../../../server/data.ts";
import { idParam } from "../../../../../server/return-to.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await getTranslations())("dataProtection.ask.title") };
}

export default async function MyPrivacyQuestionsPage({ searchParams }: Props) {
  const query = await searchParams;
  const [t, locale, timeZone, cases, clubs, wards] = await Promise.all([
    getTranslations(),
    getLocale(),
    getTimeZone(),
    getMyPrivacyCases(idParam(query.cursor)),
    getMyClubs(),
    getMyWards(),
  ]);
  const day = (iso: string) => formatDateTime(iso, { locale, timeZone, dateStyle: "medium" });
  const children = wards.wards.filter((w) => isFullGuardianshipKind(w.kind));
  const chosen = idParam(query.clubId);
  return (
    <div className="max-w-3xl space-y-8">
      <div className="space-y-1">
        <PageHeading helpTopic="data-protection.ask">{t("dataProtection.ask.title")}</PageHeading>
        <p className="text-sm text-muted">{t("dataProtection.ask.intro")}</p>
      </div>
      <FormError code={query.error} />

      {cases.items.length > 0 ? (
        <section className="space-y-2" aria-labelledby="mine">
          <h2 id="mine" className="text-xl font-semibold">
            {t("dataProtection.ask.mine")}
          </h2>
          <ul className="divide-y divide-border" data-testid="my-privacy-cases">
            {cases.items.map((c) => (
              <li key={c.id} className="space-y-1 py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <RowLink href={`/me/privacy/questions/${c.club.id}/${c.id}`}>
                    {t(enumKey("dataProtection.kinds", c.kind))}
                  </RowLink>
                  <RoleBadge label={t(enumKey("dataProtection.myStates", c.state))} />
                </div>
                <p className="text-sm text-muted">
                  {c.club.name}
                  {c.subject ? ` · ${personLabel(c.subject)}` : ""} ·{" "}
                  {c.state === "waiting"
                    ? t("dataProtection.answerBy", { date: day(c.dueAt) })
                    : t("dataProtection.askedOn", { date: day(c.askedAt) })}
                </p>
              </li>
            ))}
          </ul>
          {cases.nextCursor ? (
            <LinkButton href={`/me/privacy/questions?cursor=${cases.nextCursor}`}>
              {t("dataProtection.more")}
            </LinkButton>
          ) : null}
        </section>
      ) : null}

      <section className="space-y-3" aria-labelledby="new">
        <h2 id="new" className="text-xl font-semibold">
          {t("dataProtection.ask.new")}
        </h2>
        {clubs.clubs.length === 0 ? (
          <p>{t("dataProtection.ask.noClub")}</p>
        ) : (
          <ActionForm action="privacy-ask" back="/me/privacy/questions" className="space-y-4" guard>
            {clubs.clubs.length === 1 ? (
              <input type="hidden" name="clubId" value={clubs.clubs[0]!.club.id} />
            ) : (
              <label className="block">
                <span className="font-medium">{t("dataProtection.ask.club")}</span>
                <select
                  name="clubId"
                  required
                  defaultValue={clubs.clubs.some((c) => c.club.id === chosen) ? chosen! : ""}
                  className={`mt-1 ${inputClass}`}
                >
                  <option value="" disabled>
                    {t("dataProtection.ask.chooseClub")}
                  </option>
                  {clubs.clubs.map(({ club }) => (
                    <option key={club.id} value={club.id}>
                      {club.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {children.length > 0 ? (
              <label className="block">
                <span className="font-medium">{t("dataProtection.ask.whose")}</span>
                <select name="subjectPersonId" className={`mt-1 ${inputClass}`}>
                  <option value="">{t("dataProtection.ask.myself")}</option>
                  {children.map((w) => (
                    <option key={w.person.id} value={w.person.id}>
                      {personLabel(w.person)}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="block">
              <span className="font-medium">{t("dataProtection.ask.what")}</span>
              <select name="kind" className={`mt-1 ${inputClass}`} data-testid="privacy-kind">
                {PRIVACY_CASE_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {t(enumKey("dataProtection.kinds", kind))}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="font-medium">{t("dataProtection.ask.text")}</span>
              <span className="block text-sm text-muted">{t("dataProtection.ask.textHint")}</span>
              <textarea
                name="text"
                rows={5}
                required
                maxLength={PRIVACY_CASE_TEXT_MAX}
                className={`mt-1 ${inputClass}`}
                data-testid="privacy-text"
              />
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="aboutContact" value="1" className="mt-1" />
              {t("dataProtection.ask.aboutContact")}
            </label>
            <button type="submit" className={buttonClass} data-testid="privacy-ask">
              {t("dataProtection.ask.send")}
            </button>
          </ActionForm>
        )}
      </section>
    </div>
  );
}
