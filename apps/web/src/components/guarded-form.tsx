// SPDX-License-Identifier: AGPL-3.0-only
"use client";
import { type ComponentProps, useRef } from "react";

import { useUnsavedGuard } from "./unsaved-guard.tsx";
import type { GuardMessages } from "./unsaved-ui.tsx";

/**
 * A plain form (a GET form leading to a review step, such as a role's
 * permissions) that asks before the user leaves it with changes.
 */
export function GuardedForm({
  messages,
  children,
  ...props
}: ComponentProps<"form"> & { messages: GuardMessages; "data-testid"?: string }) {
  const formRef = useRef<HTMLFormElement | null>(null);
  const unsaved = useUnsavedGuard({
    formRef,
    enabled: true,
    draftKey: null,
    question: messages.question,
  });
  return (
    <>
      <form
        {...props}
        ref={formRef}
        onInput={unsaved.onChange}
        onChange={unsaved.onChange}
        onSubmit={unsaved.release}
      >
        {children}
      </form>
      {unsaved.pending && unsaved.ui ? (
        <unsaved.ui.LeaveDialog messages={messages} onStay={unsaved.stay} onLeave={unsaved.leave} />
      ) : null}
    </>
  );
}
