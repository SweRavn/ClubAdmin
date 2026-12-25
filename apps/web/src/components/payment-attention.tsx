// SPDX-License-Identifier: AGPL-3.0-only
// A payment or refund the provider has not given a certain answer about
// (ADR 0064, "Unanswered calls"): what is known, and for those who refund
// (club.payments.manage) asking again and saying how it ended.
import type { ClubPayment, Refund } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { ActionForm, inputClass, secondaryButtonClass } from "./action-form.tsx";

const LATE = "payment.paid_late";

async function AskAgain({ clubId, paymentId }: { clubId: string; paymentId: string }) {
  const t = await getTranslations();
  return (
    <ActionForm action="refresh-payment">
      <input type="hidden" name="clubId" value={clubId} />
      <input type="hidden" name="paymentId" value={paymentId} />
      <button type="submit" className={secondaryButtonClass} data-testid="payment-ask-again">
        {t("payments.attention.check")}
      </button>
    </ActionForm>
  );
}

export async function SettlePayment({
  clubId,
  payment,
  canSettle,
}: {
  clubId: string;
  payment: ClubPayment;
  canSettle: boolean;
}) {
  const t = await getTranslations();
  const late = payment.errorCode === LATE;
  const facts = (outcome: "paid" | "not_paid") => (
    <>
      <input type="hidden" name="clubId" value={clubId} />
      <input type="hidden" name="paymentId" value={payment.id} />
      <input type="hidden" name="outcome" value={outcome} />
    </>
  );
  return (
    <section
      aria-labelledby="payment-attention"
      className="max-w-prose space-y-4 rounded-lg border border-border bg-raised p-4"
      data-testid="payment-attention"
    >
      <h2 id="payment-attention" className="text-lg font-semibold">
        {t("payments.attention.title")}
      </h2>
      <p>
        {late
          ? t("payments.attention.paid_late")
          : payment.errorCode === "payment.amount_mismatch"
            ? t("payments.attention.amount_mismatch")
            : t("payments.attention.no_answer")}
      </p>
      {canSettle && late ? (
        <ActionForm action="settle-payment">
          {facts("not_paid")}
          <button type="submit" className={secondaryButtonClass} data-testid="payment-handled">
            {t("payments.attention.handled")}
          </button>
        </ActionForm>
      ) : null}
      {canSettle && !late ? (
        <>
          <AskAgain clubId={clubId} paymentId={payment.id} />
          <ActionForm action="settle-payment" className="space-y-2">
            {facts("paid")}
            <label className="block max-w-sm space-y-1">
              <span className="block text-sm font-medium">{t("payments.attention.reference")}</span>
              <input
                name="paymentReference"
                maxLength={64}
                pattern="[A-Za-z0-9\-]{1,64}"
                className={inputClass}
                data-testid="payment-settle-reference"
              />
              <span className="block text-sm text-muted">
                {t("payments.attention.referenceHint")}
              </span>
            </label>
            <p className="text-sm text-muted">{t("payments.attention.paidHint")}</p>
            <button
              type="submit"
              className={secondaryButtonClass}
              data-testid="payment-settle-paid"
            >
              {t("payments.attention.paid")}
            </button>
          </ActionForm>
          <ActionForm action="settle-payment" className="space-y-2">
            {facts("not_paid")}
            <p className="text-sm text-muted">{t("payments.attention.not_paidHint")}</p>
            <button
              type="submit"
              className={secondaryButtonClass}
              data-testid="payment-settle-not-paid"
            >
              {t("payments.attention.not_paid")}
            </button>
          </ActionForm>
        </>
      ) : null}
    </section>
  );
}

export async function SettleRefund({
  clubId,
  refund,
  canSettle,
}: {
  clubId: string;
  refund: Refund;
  canSettle: boolean;
}) {
  const t = await getTranslations();
  const late = refund.errorCode === LATE;
  const answer = (outcome: "refunded" | "not_refunded", label: string) => (
    <ActionForm action="settle-refund">
      <input type="hidden" name="clubId" value={clubId} />
      <input type="hidden" name="paymentId" value={refund.paymentId} />
      <input type="hidden" name="refundId" value={refund.id} />
      <input type="hidden" name="outcome" value={outcome} />
      <button
        type="submit"
        className={secondaryButtonClass}
        data-testid={`refund-settle-${outcome}`}
      >
        {label}
      </button>
    </ActionForm>
  );
  return (
    <div className="mt-2 max-w-prose space-y-2" data-testid="refund-attention">
      <p>{late ? t("payments.attention.refunded_late") : t("payments.attention.refund")}</p>
      {canSettle && late ? answer("refunded", t("payments.attention.handled")) : null}
      {canSettle && !late ? (
        <div className="flex flex-wrap gap-2">
          <AskAgain clubId={clubId} paymentId={refund.paymentId} />
          {answer("refunded", t("payments.attention.refunded"))}
          {answer("not_refunded", t("payments.attention.not_refunded"))}
        </div>
      ) : null}
    </div>
  );
}
