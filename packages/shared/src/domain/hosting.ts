// SPDX-License-Identifier: AGPL-3.0-only
// The organisation that hosts this installation: its name, link, logo and a
// short text at the bottom of every web page, also for visitors who are not
// signed in. The platform's operators set it. Plain text, never markup.
import { UI_LOCALES, type UiLocale } from "../auth/schemas.ts";
import { z } from "../zod.ts";

export const HOSTING_LIMITS = {
  name: 100,
  url: 300,
  text: 300,
  /** A logo, not a photo from a phone. */
  logoBytes: 2 * 1024 * 1024,
} as const;
export const HOSTING_LOGO_CONTENT_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type HostingLogoContentType = (typeof HOSTING_LOGO_CONTENT_TYPES)[number];
/** The longest side of the stored image (shown at most 160 pixels wide). */
export const HOSTING_LOGO_SIZES = { footer: 480 } as const;

/** Where the logo is stored; served by the API, never by the storage. */
export const hostingLogoObjectKey = (logoId: string): string => `hosting/logo/${logoId}.webp`;
/** Where an upload waits for the worker (deleted after processing, or by the bucket's rule). */
export const hostingLogoUploadKey = (logoId: string): string => `uploads/hosting/${logoId}`;

const LocalizedTextsSchema = z.object({
  sv: z.string().nullable(),
  en: z.string().nullable(),
  nb: z.string().nullable(),
});
export type HostingTexts = z.infer<typeof LocalizedTextsSchema>;

const LogoSchema = z.object({
  id: z.uuid(),
  width: z.number().int(),
  height: z.number().int(),
});

/** What everyone may see; every field null until an operator has set it. */
export const HostingOrganizationSchema = z
  .object({
    name: z.string().nullable(),
    /** https only. */
    url: z.string().nullable(),
    texts: LocalizedTextsSchema,
    logo: LogoSchema.nullable(),
  })
  .openapi("HostingOrganization");
export type HostingOrganization = z.infer<typeof HostingOrganizationSchema>;

/** The operators' view: also the latest upload that is not shown yet. */
export const OpsHostingOrganizationSchema = HostingOrganizationSchema.extend({
  upload: z
    .object({ id: z.uuid(), status: z.enum(["uploading", "processing", "failed"]) })
    .nullable(),
}).openapi("OpsHostingOrganization");
export type OpsHostingOrganization = z.infer<typeof OpsHostingOrganizationSchema>;

/** Empty means "none". */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => v || null);

export const UpdateHostingOrganizationSchema = z
  .object({
    name: optionalText(HOSTING_LIMITS.name),
    url: optionalText(HOSTING_LIMITS.url).refine((v) => {
      if (v === null) return true;
      try {
        const url = new URL(v);
        return v.startsWith("https://") && url.username === "" && url.password === "";
      } catch {
        return false;
      }
    }, "an https address"),
    texts: z.object({
      sv: optionalText(HOSTING_LIMITS.text),
      en: optionalText(HOSTING_LIMITS.text),
      nb: optionalText(HOSTING_LIMITS.text),
    }),
  })
  .strict()
  .openapi("UpdateHostingOrganization");
export type UpdateHostingOrganizationInput = z.infer<typeof UpdateHostingOrganizationSchema>;

export const StartHostingLogoUploadSchema = z
  .object({
    contentType: z.enum(HOSTING_LOGO_CONTENT_TYPES),
    size: z.number().int().min(1).max(HOSTING_LIMITS.logoBytes),
  })
  .openapi("StartHostingLogoUpload");
export type StartHostingLogoUploadInput = z.infer<typeof StartHostingLogoUploadSchema>;

export const HostingLogoUploadStartedSchema = z
  .object({
    logoId: z.uuid(),
    /** PUT the file here with exactly these headers before `uploadExpiresAt`. */
    uploadUrl: z.url(),
    headers: z.record(z.string(), z.string()),
    uploadExpiresAt: z.iso.datetime(),
  })
  .openapi("HostingLogoUploadStarted");
export type HostingLogoUploadStarted = z.infer<typeof HostingLogoUploadStartedSchema>;

export const HostingLogoParamsSchema = z.object({ logoId: z.uuid() });

/** The text for a reader: their language, else English, else whichever there is. */
export function hostingTextFor(
  texts: HostingTexts,
  locale: string,
): { text: string; locale: UiLocale } | null {
  const order = [...UI_LOCALES.filter((l) => l === locale), "en", "sv", "nb"] as const;
  for (const l of order) {
    const text = texts[l];
    if (text) return { text, locale: l };
  }
  return null;
}

/** Whether there is anything to show. */
export const hasHostingOrganization = (h: HostingOrganization): boolean =>
  h.name !== null || h.logo !== null || Object.values(h.texts).some((v) => v !== null);
