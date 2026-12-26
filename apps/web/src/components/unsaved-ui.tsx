// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// What the guard (unsaved-guard.tsx) shows: the question before leaving and
// the draft that was found. Fetched when something is typed or a draft is
// there, so that a page with forms does not start with it.

import { useEffect, useRef } from "react";

import { SKIPPED } from "./form-values.ts";

export type GuardMessages = {
  question: string;
  draftKept: string | null;
  stay: string;
  leave: string;
};

export type DraftMessages = { found: string; resume: string; discard: string };

/** Puts a draft's values back into the form's fields (those that still exist). */
export function fillForm(form: HTMLFormElement, fields: [string, string][]): void {
  const values = new Map<string, string[]>();
  for (const [name, value] of fields) values.set(name, [...(values.get(name) ?? []), value]);
  for (const element of Array.from(form.elements)) {
    if (
      !(
        element instanceof HTMLInputElement ||
        element instanceof HTMLSelectElement ||
        element instanceof HTMLTextAreaElement
      ) ||
      !element.name ||
      SKIPPED.has(element.name) ||
      (element instanceof HTMLInputElement &&
        (element.type === "hidden" || element.type === "file"))
    ) {
      continue;
    }
    const wanted = values.get(element.name) ?? [];
    if (
      element instanceof HTMLInputElement &&
      (element.type === "checkbox" || element.type === "radio")
    ) {
      element.checked = wanted.includes(element.value);
    } else if (element instanceof HTMLSelectElement && element.multiple) {
      for (const option of Array.from(element.options)) {
        option.selected = wanted.includes(option.value);
      }
    } else if (wanted.length > 0) {
      // Several fields with one name (rows): each takes the next value.
      element.value = wanted.shift() ?? "";
      values.set(element.name, wanted);
      // The text editor on it reads it again; the form is told by its caller.
      if (element instanceof HTMLTextAreaElement) element.dispatchEvent(new Event("input"));
    }
  }
}

export function LeaveDialog({
  messages,
  onStay,
  onLeave,
}: {
  messages: GuardMessages;
  onStay: () => void;
  onLeave: () => void;
}) {
  const dialog = useRef<HTMLDialogElement | null>(null);
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="max-w-sm rounded-lg border border-border bg-raised p-4 text-fg backdrop:bg-black/40"
      aria-labelledby="unsaved-question"
      data-testid="unsaved-dialog"
      onCancel={(event) => {
        event.preventDefault();
        onStay();
      }}
    >
      <p id="unsaved-question" className="font-medium">
        {messages.question}
      </p>
      {messages.draftKept ? <p className="mt-1 text-sm text-muted">{messages.draftKept}</p> : null}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button
          type="button"
          className="rounded-md bg-accent px-4 py-2 text-sm text-accent-fg"
          onClick={onStay}
          data-testid="unsaved-stay"
          autoFocus
        >
          {messages.stay}
        </button>
        <button
          type="button"
          className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-surface"
          onClick={onLeave}
          data-testid="unsaved-leave"
        >
          {messages.leave}
        </button>
      </div>
    </dialog>
  );
}

export function DraftBanner({
  messages,
  savedAt,
  onResume,
  onDiscard,
}: {
  messages: DraftMessages;
  savedAt: number;
  onResume: () => void;
  onDiscard: () => void;
}) {
  return (
    <div
      className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-accent-soft p-3 text-sm"
      role="status"
      data-testid="draft-banner"
    >
      <span>
        {messages.found}{" "}
        <time dateTime={new Date(savedAt).toISOString()}>
          {new Date(savedAt).toLocaleString(document.documentElement.lang || undefined, {
            dateStyle: "medium",
            timeStyle: "short",
          })}
        </time>
      </span>
      <span className="ml-auto flex gap-2">
        <button
          type="button"
          className="rounded-md bg-accent px-3 py-1.5 text-sm text-accent-fg"
          onClick={onResume}
          data-testid="draft-resume"
        >
          {messages.resume}
        </button>
        <button
          type="button"
          className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-surface"
          onClick={onDiscard}
          data-testid="draft-discard"
        >
          {messages.discard}
        </button>
      </span>
    </div>
  );
}
