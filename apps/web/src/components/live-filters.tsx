// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The filters of a list, updated in place (ADR 0055): a choice or a number
// replaces the URL's query, and the server renders the matches. A search
// field in it is a LiveSearch, which does the same as one types. Without
// JavaScript it is a GET form with its own button (SubmitWithoutScript).

import { usePathname, useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useRef } from "react";

const DELAY_MS = 300;

export function LiveFilters({
  children,
  className,
  testId,
}: {
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const apply = (form: HTMLFormElement) => {
    const params = new URLSearchParams();
    for (const [name, value] of new FormData(form)) {
      if (typeof value === "string" && value.trim() !== "") params.append(name, value.trim());
    }
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };
  const changed = (event: FormEvent<HTMLFormElement>) => {
    const field = event.target;
    const form = event.currentTarget;
    if (field instanceof HTMLInputElement && field.type === "search") return;
    clearTimeout(timer.current);
    if (field instanceof HTMLSelectElement) apply(form);
    else timer.current = setTimeout(() => apply(form), DELAY_MS);
  };
  return (
    <form
      method="get"
      className={className}
      data-testid={testId}
      onChange={changed}
      onSubmit={(event) => {
        event.preventDefault();
        clearTimeout(timer.current);
        apply(event.currentTarget);
      }}
    >
      {children}
    </form>
  );
}
