// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The rows of a form that can be dragged to another place (P3.23 part B).
// A drop saves at once (ADR 0055): the form is posted with `dragged` and
// `dropped`, the places before and after. The rows' buttons do the same for
// the keyboard, for touch and without JavaScript.

import { Children, type DragEvent, type ReactNode, useRef } from "react";

export function DragRows({ children }: { children: ReactNode }) {
  const list = useRef<HTMLOListElement>(null);
  const from = useRef<number | null>(null);
  const dragged = useRef<HTMLInputElement>(null);
  const dropped = useRef<HTMLInputElement>(null);
  const placeOf = (target: EventTarget | null) => {
    const row = target instanceof Element ? target.closest("ol > li") : null;
    return row ? [...(list.current?.children ?? [])].indexOf(row) : -1;
  };
  const start = (event: DragEvent) => {
    // Text that is dragged out of a note is not a row.
    if (!(event.target instanceof HTMLLIElement)) return;
    from.current = placeOf(event.target);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", "");
  };
  const drop = (event: DragEvent) => {
    const to = placeOf(event.target);
    const place = from.current;
    from.current = null;
    if (place === null || place < 0 || to < 0) return;
    event.preventDefault();
    if (to === place || !dragged.current || !dropped.current) return;
    dragged.current.value = String(place);
    dropped.current.value = String(to);
    list.current?.closest("form")?.requestSubmit();
    // Read when the form was posted; the next save is of the order that is then.
    dragged.current.value = "";
    dropped.current.value = "";
  };
  if (Children.count(children) === 0) return null;
  return (
    <>
      <input ref={dragged} type="hidden" name="dragged" />
      <input ref={dropped} type="hidden" name="dropped" />
      <ol
        ref={list}
        className="divide-y divide-border overflow-hidden rounded-lg border border-border [&>li]:cursor-grab"
        onDragStart={start}
        onDragOver={(event) => {
          if (from.current !== null) event.preventDefault();
        }}
        onDragEnd={() => {
          from.current = null;
        }}
        onDrop={drop}
      >
        {children}
      </ol>
    </>
  );
}
