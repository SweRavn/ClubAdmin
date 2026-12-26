// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The emoji button beside a text field of a form (an announcement, a post):
// the same panel as in the chat. The emoji goes in where the cursor was, at
// the end if the field has not been used. Without JavaScript the button is
// not shown; the keyboard's own emoji always work.
import { useEffect, useRef } from "react";

import { EmojiPicker, type EmojiTexts } from "./emoji-picker.tsx";

export function EmojiInsert({
  field,
  texts,
  locale,
}: {
  /** The field's `name` in the same form. */
  field: string;
  texts: EmojiTexts;
  locale: string;
}) {
  const root = useRef<HTMLSpanElement | null>(null);
  const used = useRef(false);
  const target = () => {
    const found = root.current?.closest("form")?.elements.namedItem(field);
    return found instanceof HTMLInputElement || found instanceof HTMLTextAreaElement ? found : null;
  };
  useEffect(() => {
    const form = root.current?.closest("form");
    const onFocus = (event: FocusEvent) => {
      if ((event.target as HTMLInputElement).name === field) used.current = true;
    };
    // In the field already before this script had started.
    if (document.activeElement === form?.elements.namedItem(field)) used.current = true;
    form?.addEventListener("focusin", onFocus);
    return () => form?.removeEventListener("focusin", onFocus);
  }, [field]);
  const insert = (emoji: string) => {
    const el = target();
    if (!el) return;
    const from = used.current ? (el.selectionStart ?? el.value.length) : el.value.length;
    const to = used.current ? (el.selectionEnd ?? from) : from;
    el.focus();
    // As when typing: no more than the field may hold.
    if (el.maxLength >= 0 && el.value.length - (to - from) + emoji.length > el.maxLength) return;
    el.setRangeText(emoji, from, to, "end");
    // The form's guard and its button hear of it as if it were typed.
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  return (
    // What is typed in the panel's search is not a change in the form.
    <span
      ref={root}
      className="needs-script inline-block"
      onInput={(event) => event.stopPropagation()}
      onChange={(event) => event.stopPropagation()}
    >
      <EmojiPicker texts={texts} locale={locale} onPick={insert} testId={`emoji-${field}`} />
    </span>
  );
}
