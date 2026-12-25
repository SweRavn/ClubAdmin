// SPDX-License-Identifier: AGPL-3.0-only
// A help page's text as web elements (P3.14): the tree from the shared
// parser, never raw HTML. Larger text than elsewhere: it is read, not
// scanned.
import { helpAddress, type HelpPageBlock, helpPicture } from "@laganda/help";
import type { Locale } from "@laganda/i18n";
import type { HelpInline } from "@laganda/shared";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

export async function HelpBlocks({
  locale,
  blocks,
}: {
  locale: Locale;
  blocks: readonly HelpPageBlock[];
}) {
  const t = await getTranslations();
  const inline = (nodes: readonly HelpInline[]): ReactNode[] =>
    nodes.map((n, i) => {
      switch (n.type) {
        case "text":
          return n.text;
        case "break":
          return <br key={i} />;
        case "strong":
          return <strong key={i}>{inline(n.children)}</strong>;
        case "em":
          return <em key={i}>{inline(n.children)}</em>;
        case "link":
          return (
            <a key={i} href={n.href} className="text-accent underline" rel="noreferrer noopener">
              {inline(n.children)}
            </a>
          );
        case "help":
          return (
            <a
              key={i}
              href={n.page ? helpAddress(locale, n.page, n.section) : `#${n.section}`}
              className="text-accent underline"
            >
              {inline(n.children)}
            </a>
          );
      }
    });
  return (
    <div className="space-y-4 text-lg leading-relaxed break-words" data-testid="help-text-body">
      {blocks.map((block, i) => {
        switch (block.type) {
          case "heading": {
            const id = block.section ?? undefined;
            return block.level === 3 ? (
              <h3 key={i} id={id} className="scroll-mt-4 pt-2 text-lg font-semibold">
                {inline(block.children)}
              </h3>
            ) : (
              <h2 key={i} id={id} className="scroll-mt-4 pt-4 text-2xl font-semibold">
                {inline(block.children)}
              </h2>
            );
          }
          case "paragraph":
            return <p key={i}>{inline(block.children)}</p>;
          case "list": {
            const items = block.items.map((item, j) => <li key={j}>{inline(item)}</li>);
            return block.ordered ? (
              <ol key={i} className="list-decimal space-y-2 pl-7">
                {items}
              </ol>
            ) : (
              <ul key={i} className="list-disc space-y-2 pl-7">
                {items}
              </ul>
            );
          }
          case "note":
            return (
              <aside
                key={i}
                aria-label={t("help.note")}
                className="rounded-md border-l-4 border-accent bg-accent-soft px-4 py-3"
              >
                <p className="text-base font-semibold">{t("help.note")}</p>
                <p>{inline(block.children)}</p>
              </aside>
            );
          case "picture":
            return (
              // Already sized and compressed (at most 60 KB): the image service would add nothing.
              <img
                key={i}
                src={helpPicture(locale, block.id)}
                alt={block.alt}
                width={block.width}
                height={block.height}
                loading="lazy"
                decoding="async"
                className="h-auto max-w-full rounded-md border border-border"
              />
            );
        }
      })}
    </div>
  );
}
