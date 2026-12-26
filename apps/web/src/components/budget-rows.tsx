// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The rows of the budget's forms that come and go (P3.10): new rows for
// accounts that have no line yet, as many as wanted, and the button that
// takes out a saved one. Without JavaScript there are the first new rows
// after every save, and an emptied field takes a line out.

import { type ReactNode, useEffect, useRef, useState } from "react";

// As inputClass in action-form.tsx (a server module, not importable here).
const inputClass = "w-full rounded-md border border-border bg-bg px-3 py-2";
const linkButton = "text-sm text-accent underline";

/** `first` and `step`: the numbers of the fields (`line.<n>.*`), apart from other lists' in the form. */
export function NewBudgetRows({
  choices,
  initial,
  first,
  step,
  max,
  texts,
}: {
  choices: readonly { value: string; label: string }[];
  initial: number;
  first: number;
  step: number;
  max: number;
  texts: { choose: string; amount: string; add: string; remove: string };
}) {
  const [scripted, setScripted] = useState(false);
  const [rows, setRows] = useState(() => Array.from({ length: initial }, (_, i) => i));
  const added = useRef<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => setScripted(true), []);
  useEffect(() => {
    if (added.current === null) return;
    list.current
      ?.querySelector<HTMLSelectElement>(`[name="line.${first + added.current * step}.item"]`)
      ?.focus();
    added.current = null;
  }, [rows, first, step]);
  const next = rows.length > 0 ? Math.max(...rows) + 1 : 0;
  return (
    <div ref={list} className="space-y-3">
      {rows.map((i) => (
        <div
          key={i}
          className="grid grid-cols-[minmax(0,1fr)_8rem] items-center gap-x-3 gap-y-1"
          data-testid="budget-new-row"
        >
          <select
            name={`line.${first + i * step}.item`}
            aria-label={texts.choose}
            defaultValue=""
            className={inputClass}
          >
            <option value="">{texts.choose}</option>
            {choices.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          <input
            name={`line.${first + i * step}.amount`}
            inputMode="decimal"
            aria-label={texts.amount}
            className={`${inputClass} text-right tabular-nums`}
          />
          {scripted ? (
            <button
              type="button"
              className={`${linkButton} justify-self-start`}
              onClick={() => setRows(rows.filter((r) => r !== i))}
              data-testid="budget-row-remove"
            >
              {texts.remove}
            </button>
          ) : null}
        </div>
      ))}
      {scripted && rows.length < choices.length && first + next * step < max ? (
        <button
          type="button"
          className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-surface"
          onClick={() => {
            added.current = next;
            setRows([...rows, next]);
          }}
          data-testid="budget-row-add"
        >
          {texts.add}
        </button>
      ) : null}
    </div>
  );
}

/** A saved line: "Remove" empties its fields, which takes it out when saved; until then it can be undone. */
export function SavedBudgetRow({
  children,
  texts,
}: {
  children: ReactNode;
  texts: { remove: string; removed: string; undo: string };
}) {
  const [scripted, setScripted] = useState(false);
  const [before, setBefore] = useState<readonly string[] | null>(null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => setScripted(true), []);
  const fields = () => [
    ...(body.current?.querySelectorAll<HTMLInputElement>('input:not([type="hidden"])') ?? []),
  ];
  const fill = (values: readonly string[] | null) => {
    const inputs = fields();
    inputs.forEach((input, i) => (input.value = values?.[i] ?? ""));
    // What watches the form for changes hears of it as if it was typed.
    inputs[0]?.dispatchEvent(new Event("input", { bubbles: true }));
  };
  return (
    <div data-testid="budget-row">
      <div
        ref={body}
        hidden={before !== null}
        className={
          before === null
            ? "grid grid-cols-[minmax(0,1fr)_8rem] items-center gap-x-3 gap-y-1"
            : undefined
        }
      >
        {children}
      </div>
      {scripted ? (
        <p className="text-sm" role={before ? "status" : undefined}>
          {before ? `${texts.removed} ` : null}
          <button
            type="button"
            className={linkButton}
            onClick={() => {
              setBefore(before ? null : fields().map((input) => input.value));
              fill(before);
            }}
            data-testid={before ? "budget-row-undo" : "budget-row-remove"}
          >
            {before ? texts.undo : texts.remove}
          </button>
        </p>
      ) : null}
    </div>
  );
}
