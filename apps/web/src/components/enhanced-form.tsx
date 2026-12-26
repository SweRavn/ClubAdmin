// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The form of ActionForm with JavaScript (ADR 0055): it posts to the same
// BFF action with fetch, which answers where to go as JSON. When that is the
// page the user is on (a change in place), the page's server components are
// fetched again without a reload (the frame too: the bell's count): scroll,
// focus and open sections stay, and the notice or error appears. When it is
// another page (something created, deleted, left), the browser loads it, so
// the whole frame is current there too. Without JavaScript the plain form posts and redirects
// as before; any unexpected answer falls back to the plain post. A form
// sent before this code had started is held until then (early-submits.tsx).
//
// Saved in place (ADR 0055, rule 10), the form says so where the user is: an
// editor opened with a button (a <details>) closes and its button is back,
// with the focus and "✓ Sparat"; a form that is always there gets the mark
// next to its button, and its fields are made anew from what the server has.

import type { Challenge } from "@laganda/shared";
import { usePathname, useRouter } from "next/navigation";
import {
  type FormEvent,
  Fragment,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
} from "react";

import type { FieldError } from "./field-errors.ts";
import { isChanged, valuesOf } from "./form-values.ts";
import type * as Marks from "./saved-mark.ts";
import { useUnsavedGuard } from "./unsaved-guard.tsx";
import type { DraftMessages, GuardMessages } from "./unsaved-ui.tsx";

/** What shows that a form is saved: fetched when the first form on the page is sent. */
let marks: typeof Marks | null = null;
const loadMarks = async () => {
  // Without it (no connection just then) the form is saved all the same, unmarked.
  marks ??= await import("./saved-mark.ts").catch(() => null);
};

/** The header the action route checks (server/http.ts ENHANCED_HEADER). */
const ENHANCED_HEADER = "x-laganda-enhanced";

declare global {
  interface Window {
    /** Forms sent before their code had started, with the button (early-submits.tsx). */
    lagandaHeld?: Map<HTMLFormElement, HTMLElement | null>;
  }
}

export function EnhancedForm({
  action,
  className,
  testId,
  guard,
  draft,
  fieldErrors,
  multipart,
  id,
  edits = false,
  savedText,
  children,
}: {
  action: string;
  /** Files among the fields (P3.6: a plugin's certificate): posted as multipart without JavaScript too. */
  multipart?: boolean | undefined;
  id?: string | undefined;
  /** It changes something saved: its button rests until something is changed. */
  edits?: boolean | undefined;
  /** What is shown and read out when it is saved ("Sparat"). */
  savedText: string;
  className?: string | undefined;
  testId?: string | undefined;
  /** Ask before leaving with unsaved changes (P2.7b). */
  guard?: GuardMessages | null | undefined;
  /** Keep the values as a draft in this browser under this key (P2.7b). */
  draft?: { key: string; messages: DraftMessages } | null | undefined;
  /** What is wrong per field after a failed post of this form (P2.7c). */
  fieldErrors?: readonly FieldError[] | undefined;
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const native = useRef(false);
  const [busy, setBusy] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement | null>(null);
  // The fields are made anew once they are saved: another generation of them.
  const [generation, setGeneration] = useState(0);
  const [changed, setChanged] = useState(false);
  /** What the form held when it was last saved or shown. */
  const baseline = useRef<string | null>(null);
  /** The form was changed after it was sent. */
  const touched = useRef(false);
  /** Saved: which button was used, until the page shows what the server has. */
  const saved = useRef<{ button: Marks.UsedButton | null; values: string } | null>(null);
  const settle = useRef<(() => void) | null>(null);
  // Each field's message next to it, the first field focused (P2.7c).
  const hadErrors = useRef(false);
  const errorsKey = JSON.stringify(fieldErrors ?? []);
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    const errors = JSON.parse(errorsKey) as FieldError[];
    if (errors.length === 0 && !hadErrors.current) return;
    hadErrors.current = errors.length > 0;
    let current = true;
    void import("./field-errors.ts").then(
      ({ markFields }) => {
        if (current) markFields(form, errors)?.focus();
      },
      // The page's own message at the top says it too.
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [errorsKey]);
  const unsaved = useUnsavedGuard({
    formRef,
    enabled: Boolean(guard),
    draftKey: draft?.key ?? null,
    question: guard?.question ?? "",
  });

  const compare = () => {
    if (formRef.current) setChanged(valuesOf(formRef.current) !== baseline.current);
  };
  /** A field, or a button that moves or adds rows, was used. */
  const onUse = (typed: boolean) => {
    if (typed) {
      touched.current = true;
      marks?.clearSavedMark();
    }
    // After the form's own components have answered to it.
    if (edits) requestAnimationFrame(compare);
  };

  useEffect(() => {
    const form = formRef.current;
    if (!form || !edits) return;
    // What was typed before this code had started is a change already.
    if (Array.from(form.elements).some(isChanged)) setChanged(true);
    else baseline.current = valuesOf(form);
  }, [edits]);

  // The page has been fetched again after a save.
  useEffect(() => {
    const form = formRef.current;
    const done = saved.current;
    if (refreshing || !form || !done) return;
    saved.current = null;
    baseline.current = done.values;
    if (!marks) {
      if (edits) setChanged(valuesOf(form) !== done.values);
      return;
    }
    const { announce, closeEditor, editorOf, hasFields, placeIn, sameButton, showSavedMark } =
      marks;
    // More was typed meanwhile: that is not saved, so everything stays.
    if (touched.current) {
      if (edits) setChanged(valuesOf(form) !== done.values);
      announce(savedText);
      return;
    }
    const place = placeIn(form);
    const marked = hasFields(form);
    settle.current = () => {
      baseline.current = valuesOf(form);
      setChanged(false);
      const editor = editorOf(form);
      let target: Element | null;
      if (editor) target = closeEditor(editor, place.focused);
      else {
        place.restore();
        target = done.button ? sameButton(form, done.button) : null;
      }
      if (!marked) return;
      if (target instanceof HTMLElement) showSavedMark(target, savedText);
      announce(savedText);
    };
    setGeneration((g) => g + 1);
  }, [refreshing, edits, savedText]);
  useLayoutEffect(() => {
    settle.current?.();
    settle.current = null;
  }, [generation]);

  useEffect(() => {
    const form = formRef.current;
    if (!form || form.dataset.ready) return;
    form.dataset.ready = "true";
    const held = window.lagandaHeld;
    if (!held?.has(form)) return;
    const submitter = held.get(form) ?? null;
    held.delete(form);
    form.requestSubmit(submitter?.isConnected ? submitter : null);
  }, []);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    if (native.current) return;
    const form = event.currentTarget;
    const submitter = (event.nativeEvent as SubmitEvent).submitter ?? null;
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    unsaved.onSending();
    touched.current = false;
    // The change that sent the form (a choice saved with one tap) may still be told.
    setTimeout(() => (touched.current = false), 0);
    const fallback = () => {
      unsaved.release();
      native.current = true;
      form.requestSubmit(submitter);
    };
    try {
      const values = new FormData(form, submitter);
      const sent = valuesOf(form);
      const loading = loadMarks();
      const post = async (headers: Record<string, string> = {}) => {
        const answer = await fetch(action, {
          method: "POST",
          body: values,
          headers: { [ENHANCED_HEADER]: "1", accept: "application/json", ...headers },
          credentials: "same-origin",
        });
        const json = (await answer.json().catch(() => null)) as {
          redirect?: unknown;
          external?: unknown;
          unfinished?: unknown;
          challenge?: Challenge;
        } | null;
        return { res: answer, body: json };
      };
      let { res, body } = await post();
      if (res.ok && body?.challenge) {
        // Suspicious joining (S.1): the browser solves a puzzle, about a second.
        const { solveInBrowser } = await import("./solve-challenge.ts");
        ({ res, body } = await post(await solveInBrowser(body.challenge)));
      }
      if (!res.ok || !body) return fallback();
      const answered =
        typeof body.redirect === "string" ? new URL(body.redirect, window.location.origin) : null;
      const failed =
        body.unfinished === true ||
        ["error", "draft"].some((key) => answered?.searchParams.has(key));
      const goTo = (url: string) => {
        unsaved.release();
        window.location.assign(url);
      };
      // The session was gone: nothing was saved, and the draft is there after
      // the login.
      let next: string | null = null;
      if (failed) unsaved.onFailed();
      else if (answered?.pathname !== "/login") next = unsaved.onSaved();
      if (typeof body.external === "string") return goTo(body.external);
      if (typeof body.redirect !== "string" || !body.redirect.startsWith("/")) return fallback();
      const target = new URL(body.redirect, window.location.origin);
      // The link that was clicked meanwhile, now that it is saved.
      if (next) return goTo(next);
      if (target.pathname !== pathname) return goTo(target.toString());
      // In place: the same page again from the server, scroll kept (ADR 0055).
      if (!failed) {
        await loading;
        saved.current = { button: marks?.usedButton(form, submitter) ?? null, values: sent };
      }
      startTransition(() => {
        router.replace(`${target.pathname}${target.search}`, { scroll: false });
        router.refresh();
      });
    } catch {
      fallback();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {draft && unsaved.stored && unsaved.ui ? (
        <unsaved.ui.DraftBanner
          messages={draft.messages}
          savedAt={unsaved.stored.savedAt}
          onResume={() => {
            unsaved.resume();
            onUse(true);
          }}
          onDiscard={unsaved.discard}
        />
      ) : null}
      <form
        ref={formRef}
        id={id}
        method="post"
        action={action}
        encType={multipart ? "multipart/form-data" : undefined}
        className={className}
        data-testid={testId}
        data-enhanced="true"
        data-edit={edits ? (changed ? "changed" : "rest") : undefined}
        aria-busy={busy || refreshing || undefined}
        onSubmit={(event) => void onSubmit(event)}
        onInput={() => {
          onUse(true);
          if (guard) unsaved.onChange();
        }}
        onChange={() => {
          onUse(true);
          if (guard) unsaved.onChange();
        }}
        onClick={edits ? () => onUse(false) : undefined}
      >
        <Fragment key={generation}>{children}</Fragment>
      </form>
      {guard && unsaved.pending && unsaved.ui ? (
        <unsaved.ui.LeaveDialog messages={guard} onStay={unsaved.stay} onLeave={unsaved.leave} />
      ) : null}
    </>
  );
}
