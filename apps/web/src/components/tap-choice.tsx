// SPDX-License-Identifier: AGPL-3.0-only
// One of a few choices, saved when it is tapped (ADR 0055).
import type { ReactNode } from "react";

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
      disabled={disabled}
      className={`min-h-11 rounded-md border px-4 py-2 text-sm disabled:opacity-60 ${
        chosen
          ? "border-accent bg-accent font-semibold text-accent-fg"
          : "border-border hover:bg-surface"
      }`}
      data-testid={testId}
    >
      {children}
    </button>
  );
}
