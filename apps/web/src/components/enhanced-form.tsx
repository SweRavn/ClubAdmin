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
//
// Failed (P3.33), the page's error is shown by the button that was pressed.
// A choice saved with one tap (`data-now`) shows at once, is undone if it
// fails, and a tap while the last one is sent is sent after it.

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

import { clearFailure, failedAt, NOW, showChoice } from "./failed-at.ts";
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
  csrf,
  back,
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
  /** The session's token and where to come back to, as hidden fields (or among the children). */
  csrf?: string | undefined;
  back?: string | undefined;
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
  /** Tapped while the last choice was sent: the latest is sent after it. */
  const nextChoice = useRef<HTMLButtonElement | null>(null);
  const undoChoice = useRef<(() => void) | null>(null);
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
    // More was typed meanwhile: that is not saved, so everything stays.
    if (touched.current) {
      if (edits) setChanged(valuesOf(form) !== done.values);
      marks.announce(savedText);
      return;
    }
    const say = marks.saying(form, done.button, savedText);
    settle.current = () => {
      baseline.current = valuesOf(form);
      setChanged(false);
      say();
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
    if (submitter instanceof HTMLButtonElement && submitter.hasAttribute(NOW)) {
      const undo = showChoice(submitter);
      undoChoice.current ??= undo;
      if (busy) nextChoice.current = submitter;
    }
    if (busy) return;
    setBusy(true);
    clearFailure();
    unsaved.onSending();
    touched.current = false;
    // The change that sent the form (a choice saved with one tap) may still be told.
    setTimeout(() => (touched.current = false), 0);
    let used = submitter;
    const fallback = () => {
      unsaved.release();
      native.current = true;
      form.requestSubmit(used);
    };
    try {
      let values = new FormData(form, used);
      const sent = valuesOf(form);
      const loading = loadMarks();
      const post = async (headers: Record<string, string> = {}) => {
        const answer = await fetch(action, {
          method: "POST",
          body: values,
          headers: { [ENHANCED_HEADER]: "1", accept: "application/json", ...headers },
          credentials: "same-origin",
          // A tap is sent also when the page is closed just after it.
          keepalive: used?.hasAttribute(NOW) ?? false,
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
      while (nextChoice.current) {
        const made = used;
        // Saved: if the next one is not, the choice goes back to this one.
        if (res.ok && !/[?&]error=/.test(String(body?.redirect)) && made?.isConnected) {
          undoChoice.current = () => void showChoice(made as HTMLButtonElement);
        }
        used = nextChoice.current;
        nextChoice.current = null;
        values = new FormData(form, used);
        ({ res, body } = await post());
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
      let next: string | (() => void) | null = null;
      if (failed) {
        unsaved.onFailed();
        undoChoice.current?.();
        failedAt(form, used);
      } else if (answered?.pathname !== "/login") next = unsaved.onSaved();
      if (typeof body.external === "string") return goTo(body.external);
      if (typeof body.redirect !== "string" || !body.redirect.startsWith("/")) return fallback();
      const target = new URL(body.redirect, window.location.origin);
      // The link that was clicked meanwhile, now that it is saved.
      if (typeof next === "function") {
        unsaved.release();
        return next();
      }
      if (next) return goTo(next);
      if (target.pathname !== pathname) return goTo(target.toString());
      // In place: the same page again from the server, scroll kept (ADR 0055).
      if (!failed) {
        await loading;
        saved.current = { button: marks?.usedButton(form, used) ?? null, values: sent };
      }
      startTransition(() => {
        router.replace(`${target.pathname}${target.search}`, { scroll: false });
        router.refresh();
      });
    } catch {
      const text = used?.getAttribute(NOW);
      if (!text) return fallback();
      unsaved.onFailed();
      undoChoice.current?.();
      failedAt(form, used, text);
    } finally {
      undoChoice.current = null;
      nextChoice.current = null;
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
        {csrf ? <input type="hidden" name="csrf" value={csrf} /> : null}
        {back ? <input type="hidden" name="back" value={back} /> : null}
        <Fragment key={generation}>{children}</Fragment>
      </form>
      {guard && unsaved.pending && unsaved.ui ? (
        <unsaved.ui.LeaveDialog messages={guard} onStay={unsaved.stay} onLeave={unsaved.leave} />
      ) : null}
    </>
  );
}
