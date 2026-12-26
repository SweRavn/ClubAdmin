// SPDX-License-Identifier: AGPL-3.0-only
// "Webbplats" (P3.11, ADR 0077): the club's public page on and off, its look
// and content, what teams may show, contacts, and beside it the page as it
// will be, from the same code as the page itself.
import {
  PICTURE_CONTENT_TYPES,
  PICTURE_MAX_BYTES,
  PUBLIC_ABOUT_MAX,
  PUBLIC_POST_APPROVAL,
  PUBLIC_SQUADS,
  PUBLIC_THEMES,
} from "@laganda/shared";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { Copy } from "../../../../../components/copy.tsx";
import { DragRows } from "../../../../../components/drag-rows.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { PublicFrame, PublicHome } from "../../../../../components/public-site.tsx";
import { roleName } from "../../../../../components/roles.ts";
import { TapChoice } from "../../../../../components/tap-choice.tsx";
import {
  getClubPrivacy,
  getClubRolesIfAllowed,
  getMyPermissions,
  getPublicContactSettings,
  getPublicSitePreview,
  getPublicSiteSettings,
  requireSession,
} from "../../../../../server/data.ts";
import { siteUrl } from "../../../../../server/http.ts";
import { availableGroupItems } from "../../../../../server/public-items.ts";
import { publicPath } from "../../../../../server/public-path.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("publicSiteAdmin.title") };
}

const sectionClass = "space-y-3 rounded-lg border border-border bg-raised p-4";

export default async function PublicSiteSettingsPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const [t, tAll, locale, permissions] = await Promise.all([
    getTranslations("publicSiteAdmin"),
    getTranslations(),
    getLocale(),
    getMyPermissions(clubId),
  ]);
  const has = (p: string) => (permissions.permissions as readonly string[]).includes(p);
  if (!has("club.public_pages.manage")) forbidden();
  const [settings, preview, contacts, roles, session] = await Promise.all([
    getPublicSiteSettings(clubId),
    getPublicSitePreview(clubId),
    getPublicContactSettings(clubId),
    getClubRolesIfAllowed(clubId),
    requireSession(),
  ]);
  const mayDecide = has("club.settings.update");
  const asked =
    settings.purposesNotAsked.length > 0 && mayDecide
      ? (await getClubPrivacy(clubId)).consentPurposes
      : [];
  const address = publicPath(settings.slug);
  const club = <input type="hidden" name="clubId" value={clubId} />;
  const groupItems = availableGroupItems();
  const shownBlocks = settings.blocks.filter((b) => b.shown);
  const shownGroups = settings.groups.filter((g) => g.shown);
  const groupName = (id: string | null) => settings.groups.find((g) => g.id === id)?.name ?? null;
  const roleItems = roles?.items ?? [];

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <PageHeading helpTopic="public-site.club">{t("title")}</PageHeading>
        <p className="max-w-prose text-muted">{t("intro")}</p>
        <FormError code={query.error} />
        {query.decided ? <Notice>{tAll("privacy.decisionRecorded")}</Notice> : null}
      </div>
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <div className="min-w-0 space-y-6">
          <section aria-labelledby="site-on" className={sectionClass} data-testid="site-on">
            <h2 id="site-on" className="text-lg font-semibold">
              {settings.on ? t("on.title") : t("off.title")}
            </h2>
            {settings.on ? (
              <p>
                <a
                  href={address}
                  className="break-all text-accent underline"
                  data-testid="site-link"
                >
                  {address}
                </a>{" "}
                <Copy text={siteUrl(address)} what={tAll("forms.address")} />
              </p>
            ) : (
              <>
                <p className="text-sm">{t("off.text")}</p>
                <ul className="list-disc space-y-1 pl-6 text-sm" data-testid="site-will-show">
                  {shownBlocks.map((b) => (
                    <li key={b.key}>{t(`blockHints.${b.key}`)}</li>
                  ))}
                  <li>
                    {t("off.people", {
                      squads: settings.squads,
                      contacts: contacts.items.length > 0 ? "yes" : "no",
                    })}
                  </li>
                </ul>
              </>
            )}
            <ActionForm action="public-site-turn">
              {club}
              <button
                type="submit"
                name="on"
                value={settings.on ? "false" : "true"}
                className={settings.on ? secondaryButtonClass : buttonClass}
                data-testid={settings.on ? "site-turn-off" : "site-turn-on"}
              >
                {settings.on ? t("on.button") : t("off.button")}
              </button>
            </ActionForm>
            {settings.on ? <p className="text-sm text-muted">{t("on.hint")}</p> : null}
          </section>

          {settings.purposesNotAsked.length > 0 ? (
            <section
              aria-labelledby="site-consents"
              className={sectionClass}
              data-testid="site-consents"
            >
              <h2 id="site-consents" className="text-lg font-semibold">
                {t("consents.title")}
              </h2>
              <p className="text-sm">{t("consents.text")}</p>
              {mayDecide ? (
                <ActionForm action="record-decision" className="space-y-3">
                  {club}
                  <input type="hidden" name="change.consent_purposes" value="on" />
                  {[...new Set([...asked, ...settings.purposesNotAsked])].map((p) => (
                    <input key={p} type="hidden" name="value.consent_purposes" value={p} />
                  ))}
                  <div className="grid gap-2 sm:grid-cols-3">
                    <label className="block space-y-1 text-sm">
                      <span>{tAll("privacy.body")}</span>
                      <select name="body" className={inputClass} defaultValue="board">
                        {(["board", "annual_meeting", "extra_meeting"] as const).map((b) => (
                          <option key={b} value={b}>
                            {tAll(`privacy.bodies.${b}`)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block space-y-1 text-sm">
                      <span>{tAll("privacy.decidedOn")}</span>
                      <input type="date" name="decidedOn" required className={inputClass} />
                    </label>
                    <label className="block space-y-1 text-sm">
                      <span>{tAll("privacy.reference")}</span>
                      <input name="reference" required maxLength={200} className={inputClass} />
                    </label>
                  </div>
                  <button type="submit" className={buttonClass} data-testid="site-decide">
                    {t("consents.button")}
                  </button>
                </ActionForm>
              ) : (
                <p className="text-sm text-muted">{t("consents.askManager")}</p>
              )}
            </section>
          ) : null}

          <section aria-labelledby="site-look" className={sectionClass}>
            <h2 id="site-look" className="text-lg font-semibold">
              {t("look.title")}
            </h2>
            <ActionForm action="public-site-theme" className="flex flex-wrap gap-2">
              {club}
              {PUBLIC_THEMES.map((theme) => (
                <TapChoice
                  key={theme}
                  name="theme"
                  value={theme}
                  chosen={settings.theme === theme}
                  testId={`theme-${theme}`}
                >
                  {t(`look.themes.${theme}`)}
                </TapChoice>
              ))}
            </ActionForm>
            <ActionForm action="public-site-colours" className="flex flex-wrap items-end gap-4">
              {club}
              <label className="block space-y-1 text-sm">
                <span>{t("look.primary")}</span>
                <input
                  type="color"
                  name="primaryColour"
                  defaultValue={settings.primaryColour}
                  className="block h-11 w-20"
                  data-testid="colour-primary"
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span>{t("look.accent")}</span>
                <input
                  type="color"
                  name="accentColour"
                  defaultValue={settings.accentColour ?? settings.primaryColour}
                  className="block h-11 w-20"
                  data-testid="colour-accent"
                />
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="oneColour"
                  defaultChecked={settings.accentColour === null}
                />
                {t("look.oneColour")}
              </label>
              <button type="submit" className={buttonClass} data-testid="colours-save">
                {t("look.save")}
              </button>
            </ActionForm>
            {settings.adjusted.map((which) => (
              <p key={which} className="text-sm" data-testid={`adjusted-${which}`}>
                {t(`look.adjusted.${which}`)}
              </p>
            ))}
            <div id="logo" className="space-y-2">
              <h3 className="font-medium">{t("logo.title")}</h3>
              {settings.logoUrl ? (
                <img
                  src={settings.logoUrl}
                  alt={t("logo.alt")}
                  className="h-auto max-h-24 w-auto max-w-24"
                />
              ) : null}
              {settings.logoUpload === "uploading" || settings.logoUpload === "processing" ? (
                <p role="status" className="text-sm">
                  {t("logo.processing")}
                </p>
              ) : null}
              {settings.logoUpload === "failed" ? (
                <p className="text-sm text-protected">{t("logo.failed")}</p>
              ) : null}
              <form
                method="post"
                action={`/clubs/${clubId}/public-site/logo`}
                encType="multipart/form-data"
                className="flex flex-wrap items-end gap-3"
              >
                <input type="hidden" name="csrf" value={session.record.csrf} />
                <label className="block text-sm">
                  {t("logo.choose", { mb: PICTURE_MAX_BYTES / (1024 * 1024) })}
                  <input
                    type="file"
                    name="file"
                    required
                    accept={PICTURE_CONTENT_TYPES.join(",")}
                    className="mt-1 block text-sm"
                    data-testid="logo-file"
                  />
                </label>
                <button type="submit" className={secondaryButtonClass} data-testid="logo-upload">
                  {t("logo.upload")}
                </button>
              </form>
              {settings.logo ? (
                <ActionForm action="public-site-remove-logo">
                  {club}
                  <button type="submit" className="text-sm text-accent underline">
                    {t("logo.remove")}
                  </button>
                </ActionForm>
              ) : null}
            </div>
          </section>

          <section aria-labelledby="site-content" className={sectionClass}>
            <h2 id="site-content" className="text-lg font-semibold">
              {t("content.title")}
            </h2>
            <ActionForm action="public-site-about" className="space-y-2">
              {club}
              <label className="block space-y-1">
                <span className="text-sm">{t("content.about")}</span>
                <textarea
                  name="about"
                  rows={5}
                  maxLength={PUBLIC_ABOUT_MAX}
                  defaultValue={settings.about ?? ""}
                  className={inputClass}
                  data-testid="site-about"
                />
              </label>
              <button type="submit" className={buttonClass} data-testid="site-about-save">
                {t("content.saveAbout")}
              </button>
            </ActionForm>
            <p className="text-sm text-muted">{t("content.order")}</p>
            <ActionForm action="public-site-blocks" testId="site-blocks">
              {club}
              <DragRows>
                {settings.blocks.map((b, i) => (
                  <li
                    key={b.key}
                    draggable
                    className="flex flex-wrap items-center gap-2 bg-raised px-3 py-2"
                    data-testid={`block-row-${b.key}`}
                  >
                    <input type="hidden" name="block" value={`${b.key}:${b.shown}`} />
                    <span className="min-w-0 flex-1">{t(`blocks.${b.key}`)}</span>
                    <button
                      type="submit"
                      name="up"
                      value={i}
                      disabled={i === 0}
                      aria-label={t("content.up", { block: t(`blocks.${b.key}`) })}
                      className={`${secondaryButtonClass} disabled:opacity-40`}
                    >
                      ↑
                    </button>
                    <button
                      type="submit"
                      name="down"
                      value={i}
                      disabled={i === settings.blocks.length - 1}
                      aria-label={t("content.down", { block: t(`blocks.${b.key}`) })}
                      className={`${secondaryButtonClass} disabled:opacity-40`}
                    >
                      ↓
                    </button>
                    <TapChoice
                      name="toggle"
                      value={String(i)}
                      chosen={b.shown}
                      testId={`block-toggle-${b.key}`}
                    >
                      {b.shown ? t("shown") : t("hidden")}
                    </TapChoice>
                  </li>
                ))}
              </DragRows>
            </ActionForm>
          </section>

          <section aria-labelledby="site-teams" className={sectionClass}>
            <h2 id="site-teams" className="text-lg font-semibold">
              {t("teams.title")}
            </h2>
            <p className="text-sm">{t("teams.text")}</p>
            <ul className="divide-y divide-border">
              {groupItems.map((item) => {
                const on = settings.groupItems.includes(item);
                return (
                  <li key={item} className="flex flex-wrap items-center gap-3 py-2">
                    <div className="min-w-0 flex-1">
                      <p>{t(`items.${item}.name`)}</p>
                      <p className="text-sm text-muted">{t(`items.${item}.hint`)}</p>
                    </div>
                    <ActionForm action="public-site-group-item">
                      {club}
                      {settings.groupItems.map((i) => (
                        <input key={i} type="hidden" name="current" value={i} />
                      ))}
                      <input type="hidden" name="item" value={item} />
                      <TapChoice
                        name="on"
                        value={on ? "false" : "true"}
                        chosen={on}
                        testId={`allow-${item}`}
                      >
                        {on ? t("teams.allowed") : t("teams.notAllowed")}
                      </TapChoice>
                    </ActionForm>
                  </li>
                );
              })}
            </ul>
            <h3 className="font-medium">{t("squads.title")}</h3>
            <p className="text-sm">{t("squads.text")}</p>
            <ActionForm action="public-site-squads" className="flex flex-wrap gap-2">
              {club}
              {PUBLIC_SQUADS.map((value) => (
                <TapChoice
                  key={value}
                  name="squads"
                  value={value}
                  chosen={settings.squads === value}
                  testId={`squads-${value}`}
                >
                  {t(`squads.${value}`)}
                </TapChoice>
              ))}
            </ActionForm>
            {settings.squads === "all" ? (
              <p className="rounded-md bg-notice px-3 py-2 text-sm text-notice-fg">
                {t("squads.allWarning")}
              </p>
            ) : null}
            <h3 className="font-medium">{t("teams.groups")}</h3>
            {settings.groups.length === 0 ? (
              <p className="text-sm text-muted">{t("teams.noGroups")}</p>
            ) : (
              <ul className="divide-y divide-border">
                {settings.groups.map((g) => (
                  <li key={g.id} className="flex flex-wrap items-center gap-3 py-2">
                    <a
                      href={`/groups/${g.id}/public-page`}
                      className="min-w-0 flex-1 text-accent underline"
                    >
                      {g.name}
                    </a>
                    <ActionForm action="public-mark">
                      {club}
                      <input type="hidden" name="item" value="groups" />
                      <input type="hidden" name="sourceId" value={g.id} />
                      <TapChoice
                        name="on"
                        value={g.shown ? "false" : "true"}
                        chosen={g.shown}
                        testId={`group-shown-${g.slug}`}
                      >
                        {g.shown ? t("shown") : t("hidden")}
                      </TapChoice>
                    </ActionForm>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="site-posts" className={sectionClass} data-testid="site-posts">
            <h2 id="site-posts" className="text-lg font-semibold">
              {t("posts.title")}
            </h2>
            {has("club.public_posts.publish") ? (
              <>
                <p className="text-sm">{t("posts.text")}</p>
                <p>
                  <a href={`/clubs/${clubId}/public-posts`} className="text-accent underline">
                    {t("posts.open")}
                  </a>
                </p>
              </>
            ) : null}
            <h3 className="font-medium">{t("posts.approval")}</h3>
            <p className="text-sm">{t("posts.approvalText")}</p>
            <ActionForm action="public-site-approval" className="flex flex-wrap gap-2">
              {club}
              {PUBLIC_POST_APPROVAL.map((value) => (
                <TapChoice
                  key={value}
                  name="postApproval"
                  value={value}
                  chosen={settings.postApproval === value}
                  testId={`approval-${value}`}
                >
                  {t(`posts.${value}`)}
                </TapChoice>
              ))}
            </ActionForm>
          </section>

          <section aria-labelledby="site-contacts" className={sectionClass}>
            <h2 id="site-contacts" className="text-lg font-semibold">
              {t("contacts.title")}
            </h2>
            <p className="text-sm">{t("contacts.text")}</p>
            {contacts.items.length > 0 ? (
              <ul className="divide-y divide-border">
                {contacts.items.map((c) => (
                  <li
                    key={c.id}
                    className="flex flex-wrap items-center gap-3 py-2"
                    data-testid="contact-row"
                  >
                    <div className="min-w-0 flex-1">
                      <p>
                        {c.label ??
                          (c.role
                            ? roleName(tAll, locale, {
                                scope: c.groupId ? "group" : "club",
                                templateKey: c.role.key,
                                names: c.role.names,
                              })
                            : "")}
                        {groupName(c.groupId) ? (
                          <span className="text-muted"> · {groupName(c.groupId)}</span>
                        ) : null}
                      </p>
                      <p className="text-sm break-words text-muted">
                        {[c.email, c.phone].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <ActionForm action="public-contact-remove">
                      {club}
                      <input type="hidden" name="contactId" value={c.id} />
                      <button type="submit" className={secondaryButtonClass}>
                        {t("contacts.remove")}
                      </button>
                    </ActionForm>
                  </li>
                ))}
              </ul>
            ) : null}
            <ActionForm action="public-contact-add" className="space-y-3" testId="contact-add">
              {club}
              <input
                type="hidden"
                name="position"
                value={Math.max(0, ...contacts.items.map((c) => c.position)) + 1}
              />
              <div className="grid gap-3 sm:grid-cols-2">
                {roleItems.length > 0 ? (
                  <label className="block space-y-1 text-sm">
                    <span>{t("contacts.role")}</span>
                    <select name="roleId" defaultValue="" className={inputClass}>
                      <option value="">{t("contacts.noRole")}</option>
                      {(["club", "group"] as const).map((scope) => (
                        <optgroup key={scope} label={t(`contacts.scopes.${scope}`)}>
                          {roleItems
                            .filter((r) => r.scope === scope)
                            .map((r) => (
                              <option key={r.id} value={r.id}>
                                {roleName(tAll, locale, r)}
                              </option>
                            ))}
                        </optgroup>
                      ))}
                    </select>
                  </label>
                ) : null}
                <label className="block space-y-1 text-sm">
                  <span>{t("contacts.label")}</span>
                  <input
                    name="label"
                    maxLength={60}
                    className={inputClass}
                    data-testid="contact-label"
                  />
                </label>
                <label className="block space-y-1 text-sm">
                  <span>{t("contacts.group")}</span>
                  <select name="groupId" defaultValue="" className={inputClass}>
                    <option value="">{t("contacts.wholeClub")}</option>
                    {shownGroups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1 text-sm">
                  <span>{t("contacts.email")}</span>
                  <input
                    type="email"
                    name="email"
                    maxLength={254}
                    className={inputClass}
                    data-testid="contact-email"
                  />
                </label>
                <label className="block space-y-1 text-sm">
                  <span>{t("contacts.phone")}</span>
                  <input type="tel" name="phone" maxLength={30} className={inputClass} />
                </label>
              </div>
              <button type="submit" className={buttonClass} data-testid="contact-save">
                {t("contacts.add")}
              </button>
            </ActionForm>
          </section>

          <section aria-labelledby="site-search" className={sectionClass}>
            <h2 id="site-search" className="text-lg font-semibold">
              {t("search.title")}
            </h2>
            <p className="text-sm">{t("search.text")}</p>
            <ActionForm action="public-site-indexed" className="flex flex-wrap gap-2">
              {club}
              <TapChoice name="on" value="true" chosen={settings.indexed} testId="indexed-on">
                {t("search.yes")}
              </TapChoice>
              <TapChoice name="on" value="false" chosen={!settings.indexed} testId="indexed-off">
                {t("search.no")}
              </TapChoice>
            </ActionForm>
          </section>
        </div>

        <section
          aria-labelledby="site-preview"
          className="min-w-0 space-y-2 xl:sticky xl:top-4"
          data-testid="site-preview"
        >
          <h2 id="site-preview" className="text-lg font-semibold">
            {t("preview.title")}
          </h2>
          {preview ? (
            <>
              <p className="text-sm text-muted">{t("preview.text")}</p>
              <div
                className="max-h-[80vh] overflow-auto rounded-lg border border-border"
                role="region"
                aria-labelledby="site-preview"
                tabIndex={0}
              >
                {/* Read, not used: its links lead to a page that may be off. */}
                <div inert>
                  <PublicFrame
                    site={preview}
                    links={(page) => publicPath(settings.slug, page)}
                    logoUrl={settings.logoUrl}
                    preview
                  >
                    <PublicHome site={preview} links={(page) => publicPath(settings.slug, page)} />
                  </PublicFrame>
                </div>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted">{t("preview.none")}</p>
          )}
        </section>
      </div>
    </div>
  );
}
