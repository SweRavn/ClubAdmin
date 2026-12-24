// SPDX-License-Identifier: AGPL-3.0-only
// Reading a help page or the index fetched as JSON (the app, P3.14 part C).
// The server may be newer than the app: blocks and inline elements it does
// not know are left out, unknown fields ignored, unknown guides dropped.

import { SUPPORTED_LOCALES } from "@laganda/i18n";
import { type HelpInline, z } from "@laganda/shared";

import { type HelpGuideId, isHelpGuide } from "./guides.ts";
import type { HelpIndex, HelpPage, HelpPageBlock } from "./types.ts";

/** A list without the items that do not fit the schema. */
const known = <T>(item: z.ZodType<T>) =>
  z.array(z.unknown()).transform((items) =>
    items.flatMap((value) => {
      const parsed = item.safeParse(value);
      return parsed.success ? [parsed.data] : [];
    }),
  );

const inline: z.ZodType<HelpInline> = z.lazy(() =>
  z.discriminatedUnion("type", [
    z.object({ type: z.literal("text"), text: z.string() }),
    z.object({ type: z.literal("break") }),
    z.object({ type: z.literal("strong"), children }),
    z.object({ type: z.literal("em"), children }),
    z.object({
      type: z.literal("link"),
      // Checked again: what was fetched is not trusted to hold only safe addresses.
      href: z.string().regex(/^(https:\/\/|mailto:)/),
      children,
    }),
    z.object({
      type: z.literal("help"),
      page: z.string().nullable(),
      section: z.string().nullable(),
      children,
    }),
  ]),
);
const children: z.ZodType<HelpInline[]> = z.lazy(() => known(inline));

const block: z.ZodType<HelpPageBlock> = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("heading"),
    level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    section: z.string().nullable(),
    children,
  }),
  z.object({ type: z.literal("paragraph"), children }),
  z.object({ type: z.literal("list"), ordered: z.boolean(), items: z.array(children) }),
  z.object({ type: z.literal("note"), children }),
  z.object({
    type: z.literal("picture"),
    id: z.string().regex(/^[a-z0-9-]+$/),
    alt: z.string(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }),
]);

const locale = z.enum(SUPPORTED_LOCALES);
const guideId = z.custom<HelpGuideId>((v) => typeof v === "string" && isHelpGuide(v));

export const HelpPageSchema: z.ZodType<HelpPage> = z.object({
  id: z.string(),
  locale,
  title: z.string(),
  summary: z.string(),
  guides: known(guideId),
  permissions: z.array(z.object({ id: z.string(), name: z.string() })),
  related: z.array(z.object({ id: z.string(), title: z.string() })),
  updated: z.string(),
  blocks: known(block),
});

export const HelpIndexSchema: z.ZodType<HelpIndex> = z.object({
  locale,
  guides: known(
    z.object({
      id: guideId,
      title: z.string(),
      text: z.string(),
      permissions: z.array(z.string()),
      pages: z.array(z.string()),
    }),
  ),
  pages: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      summary: z.string(),
      keywords: z.array(z.string()),
      sections: z.array(z.object({ id: z.string(), title: z.string() })),
      updated: z.string(),
    }),
  ),
});
