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

import type { Challenge } from "@laganda/shared";
import { usePathname, useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect, useRef, useState, useTransition } from "react";

import { type FieldError, markFields } from "./field-errors.ts";
import {
  DraftBanner,
  type DraftMessages,
  type GuardMessages,
  LeaveDialog,
  useUnsavedGuard,
} from "./unsaved-guard.tsx";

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
  children,
}: {
  action: string;
  /** Files among the fields (P3.6: a plugin's certificate): posted as multipart without JavaScript too. */
  multipart?: boolean | undefined;
  id?: string | undefined;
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
  const [, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement | null>(null);
  // Each field's message next to it, the first field focused (P2.7c).
  const errorsKey = JSON.stringify(fieldErrors ?? []);
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    const first = markFields(form, JSON.parse(errorsKey) as FieldError[]);
    first?.focus();
  }, [errorsKey]);
  const unsaved = useUnsavedGuard({
    formRef,
    enabled: Boolean(guard),
    draftKey: draft?.key ?? null,
  });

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
    const fallback = () => {
      unsaved.release();
      native.current = true;
      form.requestSubmit(submitter);
    };
    try {
      const values = new FormData(form, submitter);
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
      const failed = ["error", "draft"].some((key) => answered?.searchParams.has(key));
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
      {draft && unsaved.stored ? (
        <DraftBanner
          messages={draft.messages}
          savedAt={unsaved.stored.savedAt}
          onResume={unsaved.resume}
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
        aria-busy={busy || undefined}
        onSubmit={(event) => void onSubmit(event)}
        onInput={guard ? unsaved.onChange : undefined}
        onChange={guard ? unsaved.onChange : undefined}
      >
        {children}
      </form>
      {guard && unsaved.pending ? (
        <LeaveDialog messages={guard} onStay={unsaved.stay} onLeave={unsaved.leave} />
      ) : null}
    </>
  );
}
