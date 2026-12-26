// SPDX-License-Identifier: AGPL-3.0-only
// What a club's look does to a page in the light and the dark theme, and to
// the app (P3.32, ADR 0092): drawn with the same tokens and classes as the
// pages, in a style sheet of the same kind. A picture, so it is inert.

import { isProductLook, type LookBase } from "@laganda/shared";
import { BrandMark } from "@laganda/ui";
import { buttonClass, secondaryButtonClass, TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { colourPair, lookClass, lookHref } from "../server/club-look.ts";

interface PreviewProps {
  look: LookBase;
  logo: string | null;
  club: string;
}

function Theme({
  theme,
  look,
  label,
  children,
  testId,
}: {
  theme: "light" | "dark";
  look: LookBase;
  label: string;
  children: ReactNode;
  testId: string;
}) {
  return (
    <figure className="min-w-0 space-y-1">
      <figcaption className="text-sm text-muted">{label}</figcaption>
      <div
        inert
        data-preview={theme}
        className={`overflow-hidden rounded-lg border border-border bg-bg text-fg ${lookClass(colourPair(look))}`}
        data-testid={testId}
      >
        {children}
      </div>
    </figure>
  );
}

export async function LookPreview({ look, logo, club }: PreviewProps) {
  const t = await getTranslations();
  const line = isProductLook(look) ? "border-b" : "border-b-4";
  const name = (
    <>
      {logo ? <img src={logo} alt="" className="size-6 shrink-0 object-contain" /> : null}
      <span className="truncate font-semibold">{club}</span>
    </>
  );
  const page = (
    <>
      <div className={`space-y-2 border-club-line bg-surface px-3 pt-2 ${line}`}>
        <p className="flex min-w-0 items-center gap-2 text-sm">
          <BrandMark look={look} className="size-6" />
          {name}
        </p>
        <p className="flex gap-4 text-sm">
          <span className="border-b-2 border-accent pb-1 font-semibold">{t("nav.club")}</span>
          <span className="pb-1 text-muted">{t("nav.groups")}</span>
        </p>
      </div>
      <div className="space-y-3 p-3 text-sm">
        <p className="font-semibold">{t("clubLook.preview.heading")}</p>
        <p>
          {t("clubLook.preview.text")}{" "}
          <TextLink href="#look-preview" tabIndex={-1}>
            {t("clubLook.preview.link")}
          </TextLink>
        </p>
        <p>
          <span className="rounded-md bg-accent-soft px-2 py-1">
            {t("clubLook.preview.chosen")}
          </span>
        </p>
        <p className="flex flex-wrap gap-2">
          <span className={buttonClass}>{t("clubLook.preview.yes")}</span>
          <span className={secondaryButtonClass}>{t("clubLook.preview.no")}</span>
        </p>
      </div>
    </>
  );
  return (
    <div className="space-y-4" data-testid="look-preview">
      {isProductLook(look) ? null : (
        <link rel="stylesheet" href={lookHref(colourPair(look))} precedence="club" />
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Theme theme="light" look={look} label={t("clubLook.preview.light")} testId="look-light">
          {page}
        </Theme>
        <Theme theme="dark" look={look} label={t("clubLook.preview.dark")} testId="look-dark">
          {page}
        </Theme>
      </div>
      <Theme theme="light" look={look} label={t("clubLook.preview.app")} testId="look-app">
        <div className="mx-auto max-w-64 border-x border-border">
          <div
            className={`flex items-center gap-2 border-club-line bg-raised px-3 py-2 text-sm ${line}`}
          >
            {/* As the app's tabs: the logo, else the mark. */}
            {logo ? (
              <img src={logo} alt="" className="size-6 shrink-0 object-contain" />
            ) : (
              <BrandMark look={look} className="size-6" />
            )}
            <span className="truncate font-semibold">{t("schedule.title")}</span>
          </div>
          <div className="space-y-2 bg-surface p-3 text-sm">
            <p className="rounded-md bg-raised p-2">{t("clubLook.preview.heading")}</p>
            <p className={`${buttonClass} w-full`}>{t("clubLook.preview.yes")}</p>
          </div>
          <p className="flex justify-around border-t border-border bg-raised py-2 text-xs">
            <span className="font-semibold text-accent">{t("schedule.title")}</span>
            <span className="text-muted">{t("chat.nav")}</span>
            <span className="text-muted">{t("announcements.board")}</span>
          </p>
        </div>
      </Theme>
    </div>
  );
}
