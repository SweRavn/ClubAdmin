// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The Radix UI drop-down menu behind Menu (menu.tsx), loaded on first use:
// arrow keys, type-ahead, Escape, focus return. Items are links or buttons
// that submit a form elsewhere on the page (the content is in a portal,
// outside any form). A submenu opens beside the menu; on a screen with no room
// for two menus it unfolds in place, below its entry.

import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Fragment, useState } from "react";

import {
  ChevronDown,
  type MenuItem,
  type MenuLink,
  type MenuProps,
  triggerClass,
} from "./menu-trigger.tsx";

const itemClass =
  "flex w-full cursor-pointer select-none items-center gap-2 rounded-sm px-3 py-2 text-left text-sm outline-none data-[highlighted]:bg-accent-soft data-[state=open]:bg-accent-soft aria-[current]:font-semibold";
/** Never taller than the room there is: the menu scrolls instead. */
const contentClass =
  "z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-48 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-md border border-border bg-raised p-1 text-fg shadow-lg";
const separator = <DropdownMenu.Separator className="my-1 h-px bg-border" />;
/** Below this width there is no room for a menu beside the menu. */
const NARROW = "(max-width: 639px)";

function LinkItem({ link, inset }: { link: MenuLink; inset?: boolean }) {
  return (
    <DropdownMenu.Item asChild>
      <a
        href={link.href}
        className={inset ? `${itemClass} pl-6` : itemClass}
        aria-current={link.current ? "true" : undefined}
      >
        {link.label}
      </a>
    </DropdownMenu.Item>
  );
}

function SubMenu({ item }: { item: Extract<MenuItem, { kind: "sub" }> }) {
  // Asked each time the menu opens, which is when this is mounted.
  const [narrow] = useState(() => window.matchMedia(NARROW).matches);
  const [open, setOpen] = useState(false);
  const links = (inset: boolean) =>
    item.items.map((group, i) => (
      <Fragment key={group[0]?.href ?? i}>
        {i > 0 ? separator : null}
        {group.map((link) => (
          <LinkItem key={link.href} link={link} inset={inset} />
        ))}
      </Fragment>
    ));
  const current = item.current ? "true" : undefined;
  if (narrow) {
    return (
      <>
        <DropdownMenu.Item
          className={itemClass}
          aria-expanded={open}
          aria-current={current}
          onSelect={(event) => {
            event.preventDefault();
            setOpen(!open);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowRight") setOpen(true);
            if (event.key === "ArrowLeft") setOpen(false);
          }}
        >
          {item.label}
          <span className={`ml-auto ${open ? "rotate-180" : ""}`}>
            <ChevronDown />
          </span>
        </DropdownMenu.Item>
        {open ? (
          <DropdownMenu.Group aria-label={item.label}>
            {links(true)}
            {separator}
          </DropdownMenu.Group>
        ) : null}
      </>
    );
  }
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className={itemClass} aria-current={current}>
        {item.label}
        <span className="ml-auto -rotate-90">
          <ChevronDown />
        </span>
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent sideOffset={4} collisionPadding={8} className={contentClass}>
          {links(false)}
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
}

export function RadixMenu({ label, trigger, items, testId }: MenuProps) {
  return (
    // Opens at once: it is mounted by the first click on the plain trigger.
    // Non-modal: the modal variant locks page scrolling by injecting a <style>
    // element without the CSP nonce (react-remove-scroll).
    <DropdownMenu.Root modal={false} defaultOpen>
      <DropdownMenu.Trigger aria-label={label} data-testid={testId} className={triggerClass}>
        {trigger}
        <ChevronDown />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          collisionPadding={8}
          className={contentClass}
        >
          {items.map((item) => {
            if (item.kind === "separator") return <Fragment key={item.key}>{separator}</Fragment>;
            if (item.kind === "link") return <LinkItem key={item.key} link={item} />;
            if (item.kind === "sub") return <SubMenu key={item.key} item={item} />;
            return (
              <DropdownMenu.Item
                key={item.key}
                asChild
                // The menu closes (and unmounts) on select, before a native
                // click would submit: submit explicitly, with this button as submitter.
                onSelect={(event) => {
                  const button = event.currentTarget as HTMLButtonElement;
                  button.form?.requestSubmit(button);
                }}
              >
                <button
                  type="submit"
                  form={item.form}
                  name={item.name}
                  value={item.value}
                  aria-current={item.current ? "true" : undefined}
                  className={itemClass}
                >
                  {item.label}
                </button>
              </DropdownMenu.Item>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
