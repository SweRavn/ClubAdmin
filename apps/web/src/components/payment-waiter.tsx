// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Follows a pending payment (P3.6): asks the API every two seconds, for at
// most two minutes, and refreshes the server-rendered page in place once
// the payment is no longer pending (paid, declined, ...). Without
// JavaScript the page has a "Check status" button instead.
import { PAYMENT_PENDING_POLL_SECONDS } from "@clubadmin/shared";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

const MAX_MS = 2 * 60_000;

export function PaymentWaiter({
  clubId,
  paymentId,
  csrf,
  waiting,
  stillWaiting,
}: {
  clubId: string;
  paymentId: string;
  csrf: string;
  waiting: string;
  stillWaiting: string;
}) {
  const router = useRouter();
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    const ask = async () => {
      try {
        const res = await fetch(`/api/v1/clubs/${clubId}/payments/${paymentId}/refresh`, {
          method: "POST",
          headers: { accept: "application/json", "x-csrf-token": csrf },
        });
        if (res.ok) {
          const body = (await res.json()) as { payment?: { id?: string; status?: string } | null };
          if (body.payment?.status !== "pending") {
            stopped = true;
            router.refresh();
            return;
          }
        }
      } catch {
        // The network: ask again at the next turn.
      }
      if (stopped) return;
      if (Date.now() - started >= MAX_MS) {
        setGaveUp(true);
        return;
      }
      timer = setTimeout(() => void ask(), PAYMENT_PENDING_POLL_SECONDS * 1000);
    };
    timer = setTimeout(() => void ask(), PAYMENT_PENDING_POLL_SECONDS * 1000);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [clubId, paymentId, csrf, router]);
  return (
    <p className="text-sm text-muted" role="status" data-testid="payment-waiting">
      {gaveUp ? stillWaiting : waiting}
    </p>
  );
}
