// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Leaving a form with unsaved changes (P2.7b): an ActionForm with `guard`
// asks first. Closing the tab or reloading gets the browser's own prompt;
// a link inside the app gets an in-app dialog ("Stanna kvar" / "Lämna
// sidan"). With `draft` the form's values are also kept in this browser
// (localStorage, per person and form, never sent to the server) while the
// user types, and the form offers to continue them the next time it is
// opened. A successful submit clears the draft. While a form is being sent
// a link inside the app waits for the answer (every form): the page is left
// once it is saved, and stays, with the error, if it was not. So does a form
// that loads another page (choosing whom one views as). Without JavaScript nothing
// of this happens and the form works as before.

import { type RefObject, useCallback, useEffect, useRef, useState } from "react";

import { isChanged, SKIPPED } from "./form-values.ts";
import type * as UnsavedUi from "./unsaved-ui.tsx";

/** What is shown (unsaved-ui.tsx): fetched once something is typed or a draft is there. */
type Ui = typeof UnsavedUi;

const DRAFT_PREFIX = "laganda.draft.";

type Stored = { savedAt: number; fields: [string, string][] };

function readDraft(key: string): Stored | null {
  try {
    const raw = window.localStorage.getItem(DRAFT_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Stored;
    return Array.isArray(parsed.fields) && parsed.fields.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function removeDraft(key: string): void {
  try {
    window.localStorage.removeItem(DRAFT_PREFIX + key);
  } catch {
    // Storage blocked: there is nothing to remove.
  }
}

function writeDraft(key: string, form: HTMLFormElement): void {
  const fields: [string, string][] = [];
  for (const [name, value] of new FormData(form)) {
    if (SKIPPED.has(name) || typeof value !== "string") continue;
    fields.push([name, value]);
  }
  try {
    window.localStorage.setItem(
      DRAFT_PREFIX + key,
      JSON.stringify({ savedAt: Date.now(), fields } satisfies Stored),
    );
  } catch {
    // Storage full or blocked: the guard still asks.
  }
}

/** A plain left click on a link to another page of this site. */
function leavingLink(event: MouseEvent): string | null {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const anchor = (event.target as Element | null)?.closest?.("a[href]");
  if (!(anchor instanceof HTMLAnchorElement)) return null;
  if (anchor.target && anchor.target !== "_self") return null;
  if (anchor.hasAttribute("download")) return null;
  const url = new URL(anchor.href, window.location.href);
  if (url.origin !== window.location.origin) return null;
  if (url.pathname === window.location.pathname && url.search === window.location.search) {
    return null;
  }
  return url.toString();
}

export function useUnsavedGuard({
  formRef,
  enabled,
  draftKey,
  question,
}: {
  formRef: RefObject<HTMLFormElement | null>;
  enabled: boolean;
  draftKey: string | null;
  /** Asked with the browser's own dialog when ours cannot be fetched. */
  question: string;
}) {
  const dirty = useRef(false);
  /** The form is being sent: what was changed meanwhile, and the link that waits. */
  const sending = useRef(false);
  const changedMeanwhile = useRef(false);
  const waiting = useRef<string | (() => void) | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [stored, setStored] = useState<Stored | null>(null);
  const [ui, setUi] = useState<Ui | null>(null);
  const loadUi = useCallback(() => {
    // Not fetched (no connection): asked for again when it is to be shown.
    void import("./unsaved-ui.tsx").then(setUi, () => undefined);
  }, []);

  useEffect(() => {
    const draft = draftKey ? readDraft(draftKey) : null;
    setStored(draft);
    if (draft) loadUi();
  }, [draftKey, loadUi]);

  // What was typed before the page's scripts had started counts too.
  useEffect(() => {
    if (enabled && Array.from(formRef.current?.elements ?? []).some(isChanged)) {
      dirty.current = true;
      loadUi();
    }
  }, [enabled, formRef, loadUi]);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirty.current) return;
      event.preventDefault();
      // Older browsers need returnValue set to show their prompt.
      event.returnValue = "";
    };
    const onClick = (event: MouseEvent) => {
      if (!dirty.current && !sending.current) return;
      const href = leavingLink(event);
      if (!href) return;
      event.preventDefault();
      event.stopPropagation();
      // Leaving now would cut the sending off, without a word.
      if (sending.current) waiting.current = href;
      else setPending(href);
    };
    const onSubmit = (event: SubmitEvent) => {
      const form = event.target;
      if (!sending.current || !(form instanceof HTMLFormElement)) return;
      // Ours, and the others sent in place.
      if (form.dataset.enhanced) return;
      event.preventDefault();
      event.stopPropagation();
      const button = event.submitter;
      waiting.current = () => {
        if (!(button instanceof HTMLButtonElement) || button.isConnected) {
          return form.requestSubmit(button);
        }
        // The menu it was in has closed: what it would have sent.
        const chosen = document.createElement("input");
        chosen.type = "hidden";
        chosen.name = button.name;
        chosen.value = button.value;
        form.append(chosen);
        form.requestSubmit();
      };
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("click", onClick, true);
    window.addEventListener("submit", onSubmit, true);
    return () => {
      window.removeEventListener("submit", onSubmit, true);
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("click", onClick, true);
    };
  }, []);

  const onChange = useCallback(() => {
    if (!enabled) return;
    if (!dirty.current) loadUi();
    dirty.current = true;
    changedMeanwhile.current = true;
    const form = formRef.current;
    if (!draftKey || !form) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => writeDraft(draftKey, form), 300);
  }, [enabled, draftKey, formRef, loadUi]);

  /** Our own code loads another page: nothing to ask. */
  const release = useCallback(() => {
    sending.current = false;
    waiting.current = null;
    dirty.current = false;
    if (timer.current) clearTimeout(timer.current);
  }, []);

  /** The form is sent with fetch: it is unsaved until the answer is here. */
  const onSending = useCallback(() => {
    sending.current = true;
    changedMeanwhile.current = false;
    if (timer.current) clearTimeout(timer.current);
  }, []);

  /** The form came back with an error: its changes are still unsaved, and seen here. */
  const onFailed = useCallback(() => {
    sending.current = false;
    waiting.current = null;
    if (enabled) dirty.current = true;
  }, [enabled]);

  /**
   * Saved: the draft is done with. Returns the link (or how to send the form)
   * that waited, to follow now; if more was typed meanwhile, the user is asked first.
   */
  const onSaved = useCallback((): string | (() => void) | null => {
    if (draftKey) removeDraft(draftKey);
    const href = waiting.current;
    sending.current = false;
    waiting.current = null;
    dirty.current = changedMeanwhile.current;
    if (typeof href !== "string" || !dirty.current) return href;
    setPending(href);
    return null;
  }, [draftKey]);

  const stay = useCallback(() => setPending(null), []);
  const leave = useCallback(() => {
    const href = pending;
    if (!href) return;
    if (draftKey && formRef.current) writeDraft(draftKey, formRef.current);
    dirty.current = false;
    setPending(null);
    window.location.assign(href);
  }, [pending, draftKey, formRef]);

  useEffect(() => {
    if (!pending || ui) return;
    let current = true;
    void import("./unsaved-ui.tsx").then(
      (m) => current && setUi(m),
      () => {
        if (!current) return;
        if (window.confirm(question)) leave();
        else stay();
      },
    );
    return () => {
      current = false;
    };
  }, [pending, ui, question, leave, stay]);

  const resume = useCallback(() => {
    if (stored && ui && formRef.current) {
      ui.fillForm(formRef.current, stored.fields);
      dirty.current = enabled;
    }
    setStored(null);
  }, [stored, ui, formRef, enabled]);

  const discard = useCallback(() => {
    if (draftKey) removeDraft(draftKey);
    setStored(null);
  }, [draftKey]);

  return {
    ui,
    pending,
    stored,
    onChange,
    release,
    onSending,
    onFailed,
    onSaved,
    stay,
    leave,
    resume,
    discard,
  };
}
