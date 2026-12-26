// SPDX-License-Identifier: AGPL-3.0-only
// "Föreningens utseende" (P3.32, ADR 0092): the club's colours, a ready-made
// mark, the logo, and beside them how a page and the app will look. The
// colours in the address are the ones being tried; nothing is saved before
// "Spara färgerna".
import { enumKey } from "@laganda/i18n";
import {
  isProductLook,
  LOOK_VARIANTS,
  type LookAdjustment,
  type LookBase,
  lookPrimary,
  lookTheme,
  PICTURE_CONTENT_TYPES,
  PICTURE_MAX_BYTES,
} from "@laganda/shared";
import { BrandMark } from "@laganda/ui";
import { foldClass, quietButtonClass } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { LookColours } from "../../../../../components/look-colours.tsx";
import { LookPreview } from "../../../../../components/look-preview.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { RefreshWhile } from "../../../../../components/refresh-while.tsx";
import { typedColour } from "../../../../../server/club-look-actions.ts";
import { getClub, getClubLook, getMyClubs, requireSession } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("clubLook.title") };
}

const sectionClass = "space-y-3 rounded-lg border border-border bg-raised p-4";
const colourOf = (value: string | string[] | undefined): string | null =>
  typeof value === "string" ? typedColour(value) : null;

/** A small square of a colour: an SVG, since a page may write no styles (CSP). */
const Swatch = ({ colour }: { colour: string }) => (
  <svg viewBox="0 0 20 20" aria-hidden="true" className="size-5 shrink-0">
    <rect x="0.5" y="0.5" width="19" height="19" rx="4" fill={colour} stroke="currentColor" />
  </svg>
);

export default async function ClubLookPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const [t, tAll, mine] = await Promise.all([
    getTranslations("clubLook"),
    getTranslations(),
    getMyClubs(),
  ]);
  const permissions = mine.clubs.find((c) => c.club.id === clubId)?.permissions ?? [];
  if (!permissions.includes("club.look.manage")) forbidden();
  const [settings, club, session] = await Promise.all([
    getClubLook(clubId),
    getClub(clubId),
    requireSession(),
  ]);
  const { look, chosenVariant, activityVariant } = settings;
  const primary = colourOf(query.primary);
  const accent = colourOf(query.accent);
  /** What the preview shows: the colours being tried, else what the club has. */
  const tried: LookBase = primary
    ? { variant: look.variant, primaryColour: primary, accentColour: accent }
    : look;
  const fields = (l: LookBase) => ({
    primary: lookPrimary(l),
    accent: l.accentColour ?? lookPrimary(l),
    one: l.accentColour === null,
  });
  const theme = tried.primaryColour ? lookTheme(tried.primaryColour, tried.accentColour) : null;
  const adjusted: Record<LookAdjustment, [string | null, string | undefined]> = {
    primary_light: [tried.primaryColour, theme?.light.accent],
    primary_dark: [tried.primaryColour, theme?.dark.accent],
    accent_light: [tried.accentColour, theme?.light.line],
    accent_dark: [tried.accentColour, theme?.dark.line],
  };
  const clubField = <input type="hidden" name="clubId" value={clubId} />;
  const page = `/clubs/${clubId}/look`;
  const own = look.primaryColour !== null || look.logo !== null || chosenVariant !== null;
  const variantName = (v: (typeof LOOK_VARIANTS)[number]) => tAll(enumKey("clubLook.variants", v));
  const choices = [
    { value: "", variant: activityVariant, chosen: chosenVariant === null },
    ...LOOK_VARIANTS.map((v) => ({ value: v, variant: v, chosen: chosenVariant === v })),
  ];

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <PageHeading helpTopic="club.look">{t("title")}</PageHeading>
        <p className="max-w-prose text-muted">{t("intro")}</p>
        <FormError code={query.error} />
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <section aria-labelledby="look-colours" className={`min-w-0 ${sectionClass}`}>
          <h2 id="look-colours" className="text-lg font-semibold">
            {t("colours.title")}
          </h2>
          <p className="text-sm">{t("colours.text")}</p>
          <ActionForm
            action="club-look-colours"
            back={page}
            className="space-y-4"
            testId="look-colours-form"
          >
            {clubField}
            <LookColours
              saved={fields(look)}
              shown={fields(tried)}
              texts={{
                primary: { label: t("colours.primary"), code: t("colours.primaryCode") },
                accent: { label: t("colours.accent"), code: t("colours.accentCode") },
                one: t("colours.one"),
              }}
            />
            <button type="submit" className={buttonClass} data-testid="look-save">
              {t("colours.save")}
            </button>
          </ActionForm>
          {theme && theme.adjusted.length > 0 ? (
            <div className="space-y-2 text-sm" data-testid="look-adjusted">
              <h3 className="font-medium">{t("adjusted.title")}</h3>
              <p>{t("adjusted.text")}</p>
              <ul className="space-y-1">
                {theme.adjusted.map((which) => {
                  const [from, to] = adjusted[which];
                  return from && to ? (
                    <li key={which} className="flex items-center gap-2">
                      <Swatch colour={from} />
                      <span aria-hidden="true">→</span>
                      <Swatch colour={to} />
                      <span className="min-w-0">{t(`adjusted.${which}`)}</span>
                    </li>
                  ) : null;
                })}
              </ul>
            </div>
          ) : null}
        </section>

        {/* After the colours on a phone, beside everything on a wide screen. */}
        <section
          aria-labelledby="look-preview"
          className="min-w-0 space-y-3 lg:sticky lg:top-4 lg:col-start-2 lg:row-span-2 lg:row-start-1"
        >
          <h2 id="look-preview" className="text-lg font-semibold">
            {t("preview.title")}
          </h2>
          <p className="text-sm text-muted">
            {primary ? t("preview.notSaved") : t("preview.saved")}
          </p>
          <LookPreview look={tried} logo={look.logo?.small ?? null} club={club.name} />
        </section>
        <div className="min-w-0 space-y-6">
          <section aria-labelledby="look-variant" className={sectionClass}>
            <h2 id="look-variant" className="text-lg font-semibold">
              {t("variant.title")}
            </h2>
            <p className="text-sm">
              {look.primaryColour ? t("variant.textOwnColours") : t("variant.text")}
            </p>
            <ActionForm
              action="club-look-variant"
              back={page}
              className="grid grid-cols-2 gap-2 sm:grid-cols-3"
              testId="look-variants"
            >
              {clubField}
              {choices.map(({ value, variant, chosen }) => (
                <button
                  key={value}
                  type="submit"
                  name="variant"
                  value={value}
                  aria-pressed={chosen}
                  className={`${value ? "" : "col-span-full"} flex min-h-11 items-center gap-2 rounded-md border px-2 py-2 text-left text-sm ${
                    chosen
                      ? "border-accent bg-accent-soft font-semibold"
                      : "border-border hover:bg-surface"
                  }`}
                  data-testid={`variant-${value || "activity"}`}
                >
                  <BrandMark look={{ ...look, variant }} className="size-9" />
                  <span className="min-w-0">
                    {value
                      ? variantName(variant)
                      : t("variant.activity", { variant: variantName(variant) })}
                  </span>
                </button>
              ))}
            </ActionForm>
          </section>

          <section aria-labelledby="logo" className={sectionClass}>
            <h2 id="logo" className="text-lg font-semibold">
              {t("logo.title")}
            </h2>
            <p className="text-sm">{t("logo.text")}</p>
            {look.logo ? (
              <img
                src={look.logo.large}
                alt={t("logo.alt")}
                className="h-auto max-h-24 w-auto max-w-24"
                data-testid="look-logo"
              />
            ) : null}
            {settings.logoUpload === "uploading" || settings.logoUpload === "processing" ? (
              <p role="status" className="text-sm">
                {t("logo.processing")}
                {settings.logoUpload === "processing" ? <RefreshWhile /> : null}
              </p>
            ) : null}
            {settings.logoUpload === "failed" ? (
              <p className="text-sm text-danger">{t("logo.failed")}</p>
            ) : null}
            <form
              method="post"
              action={`${page}/logo`}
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
                  className="mt-1 block max-w-full text-sm"
                  data-testid="logo-file"
                />
              </label>
              <button type="submit" className={secondaryButtonClass} data-testid="logo-upload">
                {t("logo.upload")}
              </button>
            </form>
            {look.logo ? (
              <ActionForm action="club-look-remove-logo" back={page}>
                {clubField}
                <button type="submit" className={quietButtonClass} data-testid="logo-remove">
                  {t("logo.remove")}
                </button>
              </ActionForm>
            ) : null}
          </section>

          {own ? (
            <details className="text-sm">
              <summary className={foldClass} data-testid="look-reset-open">
                {t("reset.title")}
              </summary>
              <div className="mt-2 space-y-2">
                <p>
                  {isProductLook({
                    variant: activityVariant,
                    primaryColour: null,
                    accentColour: null,
                  })
                    ? t("reset.textProduct")
                    : t("reset.text", { variant: variantName(activityVariant) })}
                </p>
                <ActionForm action="club-look-reset" back={page}>
                  {clubField}
                  <button type="submit" className={secondaryButtonClass} data-testid="look-reset">
                    {t("reset.button")}
                  </button>
                </ActionForm>
              </div>
            </details>
          ) : null}
        </div>
      </div>
    </div>
  );
}
