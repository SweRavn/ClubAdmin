// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The club's colours (P3.32): each with the browser's colour chooser and its
// code, for a club that knows its own. What is chosen goes to the address, so
// that the server draws the preview; nothing is saved before "Spara". Without
// JavaScript the codes are the form.

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

const DELAY_MS = 300;
const CODE = /^#?([0-9a-f]{6})$/i;

export interface ColourTexts {
  label: string;
  code: string;
}

function ColourField({
  name,
  texts,
  saved,
  shown,
  testId,
}: {
  name: string;
  texts: ColourTexts;
  /** What the club has, and what the preview shows (from the address). */
  saved: string;
  shown: string;
  testId: string;
}) {
  const chooser = useRef<HTMLInputElement>(null);
  const code = useRef<HTMLInputElement>(null);
  // A preview opened again: its colours are a change that is not saved.
  useEffect(() => {
    if (shown === saved || !code.current || !chooser.current) return;
    code.current.value = shown;
    chooser.current.value = shown;
    // Once: later the fields lead, and the address follows.
  }, []);
  return (
    <div className="space-y-1 text-sm">
      <label htmlFor={testId} className="block">
        {texts.label}
      </label>
      <div className="flex max-w-60 flex-wrap items-center gap-2">
        <input
          ref={chooser}
          id={testId}
          type="color"
          defaultValue={saved}
          className="h-11 w-16 cursor-pointer rounded-md border border-border bg-bg p-1"
          data-testid={testId}
          onInput={(event) => {
            if (code.current) code.current.value = event.currentTarget.value;
          }}
        />
        <input
          ref={code}
          name={name}
          defaultValue={saved}
          aria-label={texts.code}
          maxLength={7}
          autoComplete="off"
          spellCheck={false}
          className="h-11 w-28 rounded-md border border-border bg-bg px-3 font-mono"
          data-testid={`${testId}-code`}
          onInput={(event) => {
            const hex = CODE.exec(event.currentTarget.value.trim())?.[1];
            if (hex && chooser.current) chooser.current.value = `#${hex.toLowerCase()}`;
          }}
        />
      </div>
    </div>
  );
}

export function LookColours({
  saved,
  shown,
  texts,
}: {
  saved: { primary: string; accent: string; one: boolean };
  shown: { primary: string; accent: string; one: boolean };
  texts: { primary: ColourTexts; accent: ColourTexts; one: string };
}) {
  const router = useRouter();
  const pathname = usePathname();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const one = useRef<HTMLInputElement>(null);
  const preview = (form: HTMLFormElement | null) => {
    if (!form) return;
    const values = new FormData(form);
    const hex = (name: string) => {
      const value = values.get(name);
      return typeof value === "string" ? CODE.exec(value.trim())?.[1] : undefined;
    };
    const [primary, accent] = [hex("primaryColour"), hex("accentColour")];
    if (!primary) return;
    const query = new URLSearchParams({ primary: primary.toLowerCase() });
    if (accent && values.get("oneColour") !== "on") query.set("accent", accent.toLowerCase());
    router.replace(`${pathname}?${query}`, { scroll: false });
  };
  useEffect(() => {
    if (one.current && shown.one !== saved.one) one.current.checked = shown.one;
    // Saved before the preview had come: it would take the place of the page
    // that says so, and show the colours as not saved.
    const form = one.current?.form;
    const stop = () => clearTimeout(timer.current);
    form?.addEventListener("submit", stop);
    // Written before this code had started: the preview has not heard of it.
    const written = form && new FormData(form).get("primaryColour");
    if (written !== shown.primary) preview(form ?? null);
    return () => {
      stop();
      form?.removeEventListener("submit", stop);
    };
  }, []);
  return (
    <div
      className="flex flex-wrap items-end gap-x-6 gap-y-3"
      onInput={(event) => {
        const { form } = event.target as HTMLInputElement;
        clearTimeout(timer.current);
        timer.current = setTimeout(() => preview(form), DELAY_MS);
      }}
    >
      <ColourField
        name="primaryColour"
        texts={texts.primary}
        saved={saved.primary}
        shown={shown.primary}
        testId="look-primary"
      />
      <ColourField
        name="accentColour"
        texts={texts.accent}
        saved={saved.accent}
        shown={shown.accent}
        testId="look-accent"
      />
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          ref={one}
          type="checkbox"
          name="oneColour"
          defaultChecked={saved.one}
          data-testid="look-one-colour"
        />
        {texts.one}
      </label>
    </div>
  );
}
