// SPDX-License-Identifier: AGPL-3.0-only
// One of a few choices, saved when it is tapped (ADR 0055).
import type { ReactNode } from "react";

/** 44 px high; the chosen one is filled (`aria-pressed`, so it shows as soon as it is tapped). */
export const choiceClass =
  "min-h-11 rounded-md border border-border px-4 text-sm hover:bg-surface disabled:opacity-60 " +
  "aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:font-semibold aria-pressed:text-accent-fg";

export function TapChoice({
  name,
  value,
  chosen,
  testId,
  disabled = false,
  children,
}: {
  name: string;
  value: string;
  chosen: boolean;
  testId?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="submit"
      name={name}
      value={value}
      aria-pressed={chosen}
      data-now=""
      disabled={disabled}
      className={`${choiceClass} py-2`}
      data-testid={testId}
    >
      {children}
    </button>
  );
}
