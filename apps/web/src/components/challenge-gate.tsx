// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// An invitation page on suspicious traffic (S.1): the browser solves the
// puzzle and the page loads again with the proof. A second challenge (the
// proof was used up by a reload) waits for a tap, so it never loops.
import type { Challenge } from "@clubadmin/shared";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

export function ChallengeGate({
  challenge,
  here,
  retried,
  texts,
}: {
  challenge: Challenge;
  /** The page's own address, to which the proof is added. */
  here: string;
  retried: boolean;
  texts: { working: string; retry: string; failed: string };
}) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "working" | "failed">(retried ? "idle" : "working");
  const start = useCallback(async () => {
    setState("working");
    try {
      const { solve } = await import("./solve-challenge.ts");
      const proof = await solve(challenge);
      router.replace(`${here}${here.includes("?") ? "&" : "?"}proof=${encodeURIComponent(proof)}`);
    } catch {
      setState("failed");
    }
  }, [challenge, here, router]);
  // Once per challenge, also when React runs the effect twice (Strict Mode):
  // the second solution would find the first one used.
  const started = useRef<string | null>(null);
  useEffect(() => {
    if (retried || started.current === challenge.token) return;
    started.current = challenge.token;
    void start();
  }, [retried, start, challenge.token]);
  return (
    <div className="space-y-2" data-testid="challenge-gate">
      <p role="status">{state === "failed" ? texts.failed : texts.working}</p>
      {state === "working" ? null : (
        <button
          type="button"
          className="rounded-md bg-accent px-4 py-2 text-sm text-accent-fg"
          onClick={() => void start()}
        >
          {texts.retry}
        </button>
      )}
    </div>
  );
}
