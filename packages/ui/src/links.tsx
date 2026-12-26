// SPDX-License-Identifier: AGPL-3.0-only
// What a link or a button looks like says what it does (ADR 0055, rule 12).
// The looks are the classes in links.css; the names are short because they
// are repeated in every page's data. Pages use these components, never the
// classes (lint: laganda/navigation-look). No JavaScript in the browser.

import type { ComponentPropsWithoutRef, ReactNode } from "react";

import {
  buttonClass,
  foldClass,
  openerClass,
  quietButtonClass,
  secondaryButtonClass,
} from "./look.ts";

export { buttonClass, foldClass, openerClass, quietButtonClass, secondaryButtonClass };

type LinkProps = ComponentPropsWithoutRef<"a"> & Partial<Record<`data-${string}`, string>>;

const classes = (own: string, more: string | undefined) => (more ? `${own} ${more}` : own);

/** Does or begins something, or leads on (the next page of a list, a file). */
export function LinkButton({
  look,
  className,
  ...rest
}: LinkProps & { look?: "primary" | "quiet" | undefined }) {
  const own =
    look === "primary" ? buttonClass : look === "quiet" ? quietButtonClass : secondaryButtonClass;
  return <a className={classes(own, className)} {...rest} />;
}

/** Underlined: only a link inside a text or among facts, and people's names. */
export function TextLink({ className, ...rest }: LinkProps) {
  return <a className={classes("tlink", className)} {...rest} />;
}

/**
 * The link of a list's row (`<li>`): the whole row can be pressed and has an
 * arrow at its end. Other controls in the row still work on their own.
 */
export function RowLink({ className, ...rest }: LinkProps) {
  return <a className={classes("rowlink", className)} {...rest} />;
}

/** What a table's row or a card is about: the name with an arrow. */
export function GoLink({ className, ...rest }: LinkProps) {
  return <a className={classes("golink", className)} {...rest} />;
}

/** To what the page belongs to, where the breadcrumbs do not already lead there. */
export function BackLink({ className, ...rest }: LinkProps) {
  return <a className={classes("backlink", className)} {...rest} />;
}

/* An attribute that is not there is left out, not `undefined`: that would be
   written in the data of every page, which counts in its budget. */

export interface TabItem {
  key: string;
  href: string;
  label: ReactNode;
  current?: boolean;
  testId?: string | undefined;
}

/**
 * The parts of one thing, below its heading. They are links (`aria-current`),
 * not an ARIA tab list. On a narrow screen the row scrolls within itself; the
 * script in early-submits.tsx brings the current one into view. One part is
 * no choice: nothing is shown.
 */
export function Tabs({
  label,
  items,
  testId,
}: {
  label: string;
  items: readonly TabItem[];
  testId?: string;
}) {
  if (items.length < 2) return null;
  return (
    <nav aria-label={label} className="tabs" data-testid={testId}>
      {items.map((item) => (
        <a
          key={item.key}
          href={item.href}
          {...(item.current ? { "aria-current": "page" } : {})}
          {...(item.testId ? { "data-testid": item.testId } : {})}
        >
          {item.label}
        </a>
      ))}
    </nav>
  );
}

/**
 * What the list below shows (open or closed, a club, a day): plain links
 * inside, the chosen one with `aria-current`.
 */
export function Choices({
  className,
  ...rest
}: ComponentPropsWithoutRef<"nav"> & { "data-testid"?: string }) {
  return <nav className={classes("choices", className)} {...rest} />;
}

export interface RowItem {
  key: string;
  href: string;
  label: ReactNode;
  /** One line about what is there. */
  hint?: ReactNode;
  /** Beside the arrow: a count, a mark. */
  end?: ReactNode;
  testId?: string | undefined;
}

/** A list to choose in: rows with an arrow. */
export function LinkRows({ items, testId }: { items: readonly RowItem[]; testId?: string }) {
  if (items.length === 0) return null;
  return (
    <ul data-testid={testId}>
      {items.map((item) => (
        <li key={item.key} className="flex items-center gap-3">
          <span className="min-w-0 flex-1">
            <RowLink href={item.href} data-testid={item.testId}>
              {item.label}
            </RowLink>
            {item.hint ? <span className="block text-sm text-muted">{item.hint}</span> : null}
          </span>
          {item.end}
        </li>
      ))}
    </ul>
  );
}

export interface MoreItem {
  key: string;
  href: string;
  label: ReactNode;
  testId?: string | undefined;
}

/**
 * "Mer": what one seldom does. The browser's own popover (as the "?" of the
 * help): it opens, closes with Escape or a press beside it and gives the focus
 * back without any script of ours, and it works without JavaScript. A browser
 * without popovers shows the links where they stand.
 */
export function MoreMenu({
  id = "more",
  label,
  items,
}: {
  /** Unique on the page. */
  id?: string;
  label: string;
  items: readonly (MoreItem | false | null | undefined)[];
}) {
  const shown = items.filter((item) => Boolean(item)) as MoreItem[];
  if (shown.length === 0) return null;
  return (
    <span className="more print:hidden">
      <button type="button" popoverTarget={id} className="btn opener" data-testid={id}>
        {label}
      </button>
      <ul id={id} popover="auto" className="more-list" aria-label={label}>
        {shown.map((item) => (
          <li key={item.key}>
            <a href={item.href} data-testid={item.testId}>
              {item.label}
            </a>
          </li>
        ))}
      </ul>
    </span>
  );
}

export interface PlaceItem {
  key: string;
  href: string;
  label: string;
  current: boolean;
}

/**
 * The places always in view at the bottom of a phone (ADR 0055, rule 13), as
 * the app's tabs. The last one, "Mer", opens the main menu, an element with
 * `popover` elsewhere on the page. The icons are in frame.css, by the item's
 * key. Hidden on a wider screen, and in a browser without popovers, where the
 * main menu itself is shown.
 */
export function PhoneBar({
  label,
  items,
  more,
}: {
  label: string;
  items: readonly PlaceItem[];
  /** `opens`: the main menu's id. `current`: the page is in it. */
  more: { label: string; opens: string; current: boolean };
}) {
  return (
    <nav aria-label={label} className="phonebar">
      {items.map((item) => (
        <a
          key={item.key}
          href={item.href}
          className={`i-${item.key}`}
          {...(item.current ? { "aria-current": "page" } : {})}
          data-testid={`tab-${item.key}`}
        >
          {item.label}
        </a>
      ))}
      <button
        type="button"
        popoverTarget={more.opens}
        className="i-more"
        {...(more.current ? { "aria-current": "true" } : {})}
        data-testid="tab-more"
      >
        {more.label}
      </button>
    </nav>
  );
}
