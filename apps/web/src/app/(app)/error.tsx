// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Unexpected errors inside the app frame. Production hides the message; the
// digest identifies the error in the server logs.

import { secondaryButtonClass } from "@laganda/ui/look";
import { type ComponentType, lazy, Suspense } from "react";

import { useClientTexts } from "../../components/client-texts.tsx";

/** Every page brings this file along, so the button is fetched when there is an error; or left out. */
const CopyButton = lazy<ComponentType<{ text: string; label: string; done: string }>>(() =>
  import("../../components/copy-button.tsx").then(
    (m) => ({ default: m.CopyButton }),
    () => ({ default: () => null }),
  ),
);

export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const texts = useClientTexts();
  return (
    <div role="alert" className="mx-auto max-w-xl space-y-4 py-12 text-center" data-testid="error">
      <h1 className="text-2xl font-semibold">{texts.errorTitle}</h1>
      <p className="text-muted">{texts.errorText}</p>
      {error.digest ? (
        <p className="font-mono text-sm">
          {texts.errorReference.replace("{id}", error.digest)}{" "}
          <Suspense>
            <CopyButton text={error.digest} label={texts.copyErrorId} done={texts.copied} />
          </Suspense>
        </p>
      ) : null}
      <button type="button" onClick={reset} className={secondaryButtonClass}>
        {texts.retry}
      </button>
    </div>
  );
}
