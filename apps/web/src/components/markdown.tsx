// SPDX-License-Identifier: AGPL-3.0-only
// The shared Markdown subset (P2.3, ADR 0053) as web elements: the tree from
// @laganda/shared, never raw HTML. Links are https or mailto only (the
// parser checked them) and open in a new tab without a referrer. Headings
// and, for governing documents (`settings`), settings markers (P2.4): a
// marker shows its value, marked, with the setting's key for the editor.
import { type MarkdownInline, parseMarkdown } from "@laganda/shared";
import { TextLink } from "@laganda/ui/links";
import { Fragment, type ReactNode } from "react";

const LINK_REL = "noreferrer noopener";
/** Text anybody may have written: search engines are told not to follow it. */
const UGC_REL = "nofollow ugc noreferrer noopener";

function inline(nodes: readonly MarkdownInline[], key = "", rel = LINK_REL): ReactNode[] {
  return nodes.map((n, i) => {
    const k = `${key}${i}`;
    switch (n.type) {
      case "text":
        return n.text;
      case "break":
        return <br key={k} />;
      case "strong":
        return <strong key={k}>{inline(n.children, `${k}.`, rel)}</strong>;
      case "em":
        return <em key={k}>{inline(n.children, `${k}.`, rel)}</em>;
      case "link":
        return (
          <TextLink key={k} href={n.href} target="_blank" rel={rel}>
            {inline(n.children, `${k}.`, rel)}
          </TextLink>
        );
      case "setting":
        return (
          <span
            key={k}
            className="rounded bg-accent-soft px-1 font-medium"
            data-setting={n.key}
            title={n.key}
          >
            {n.value}
          </span>
        );
    }
  });
}

const HEADING_CLASS = {
  1: "text-xl font-semibold",
  2: "text-lg font-semibold",
  3: "font-semibold",
};

export function Markdown({
  source,
  testId,
  settings = false,
  ugc = false,
  picture,
}: {
  source: string;
  testId?: string;
  /** Show settings markers (governing documents). */
  settings?: boolean;
  /** Written by members, for everyone on the internet (P3.11). */
  ugc?: boolean;
  /**
   * The text can have pictures of its own (ADR 0088): shows one, with what the
   * text says that it shows. Null: it is not there for this reader.
   */
  picture?: (id: string, alt: string) => ReactNode;
}) {
  const rel = ugc ? UGC_REL : LINK_REL;
  return (
    <div className="space-y-3 break-words" data-testid={testId}>
      {parseMarkdown(source, { settings, pictures: Boolean(picture) }).map((block, i) =>
        block.type === "picture" ? (
          <Fragment key={i}>{picture?.(block.id, block.alt)}</Fragment>
        ) : block.type === "heading" ? (
          block.level === 1 ? (
            <h2 key={i} className={HEADING_CLASS[1]}>
              {inline(block.children, "", rel)}
            </h2>
          ) : block.level === 2 ? (
            <h3 key={i} className={HEADING_CLASS[2]}>
              {inline(block.children, "", rel)}
            </h3>
          ) : (
            <h4 key={i} className={HEADING_CLASS[3]}>
              {inline(block.children, "", rel)}
            </h4>
          )
        ) : block.type === "paragraph" ? (
          <p key={i}>{inline(block.children, "", rel)}</p>
        ) : block.ordered ? (
          <ol key={i} className="list-decimal space-y-1 pl-6">
            {block.items.map((item, j) => (
              <li key={j}>{inline(item, "", rel)}</li>
            ))}
          </ol>
        ) : (
          <ul key={i} className="list-disc space-y-1 pl-6">
            {block.items.map((item, j) => (
              <li key={j}>{inline(item, "", rel)}</li>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}
