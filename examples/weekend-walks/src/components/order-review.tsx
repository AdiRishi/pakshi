import { useState } from "react";

import { audioMessages } from "../audio-messages";
import type { Locale } from "../locale";
import { formatMoney } from "../money";
import { openPurchase } from "../purchase-log";
import { cancelPayment, confirmBasket } from "../purchases";
import type { Quote } from "../shop";
import { shopMessages } from "../shop-messages";
import { usePayment } from "../use-purchase";
import { TextButton } from "./account-fields";
import { Button } from "./button";
import { DeliveryTerms, OrderLines, Totals } from "./order-view";

interface OrderReviewProps {
  quoteId: string;
  /** Missing when the buyer already agreed to this quote and has a payment open for it. */
  quote?: Quote;
  locale: Locale;
  /** Returns to the basket, with a reason when the buyer has to check it again. */
  onChange: (reason?: string) => void;
}

export function OrderReview({ quoteId, quote, locale, onChange }: OrderReviewProps) {
  const t = shopMessages[locale];
  const { status, pay } = usePayment(locale);
  const [refused, setRefused] = useState(false);
  const [cancelling, setCancelling] = useState<"idle" | "pending" | "failed">("idle");

  function cancel() {
    setCancelling("pending");
    cancelPayment({ data: { quoteId } })
      .then((purchase) => {
        setCancelling(purchase?.status === "pending" ? "failed" : "idle");
        // The buyer paid before the cancellation arrived, so show the receipt.
        if (purchase?.status === "paid") confirm();
        else if (purchase?.status !== "pending") onChange();
      })
      .catch(() => setCancelling("failed"));
  }

  function confirm() {
    setRefused(false);
    pay({
      open: () =>
        openPurchase({ slot: `basket/${quoteId}`, kind: "basket", locale }, () => quoteId),
      send: ({ id }) => confirmBasket({ data: { quoteId: id } }),
      onRefused(refusal) {
        if (refusal.status === "rejected") return onChange(audioMessages[locale].purchaseRefused);
        if (refusal.status !== "blocked") return setRefused(true);
        const { reason } = refusal;
        onChange(
          reason === "expired" || reason === "changed" ? t.blocked[reason] : t.blocked.stock,
        );
      },
    });
  }

  const pending = status === "pending";
  const action = !quote
    ? t.continuePayment
    : quote.amount === 0
      ? t.placeOrder
      : t.payFor(formatMoney(quote.amount, locale));
  return (
    <div className="grid gap-x-24 gap-y-10 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <div>
        {quote ? (
          <>
            <OrderLines lines={quote.lines} locale={locale} />
            {quote.delivery && (
              <div className="pt-6 text-lg">
                <h2 className="mb-2 text-xl! tracking-tight!">{t.deliverTo}</h2>
                <DeliveryTerms delivery={quote.delivery} />
              </div>
            )}
          </>
        ) : (
          <>
            <h2>{t.paymentOpen}</h2>
            <p className="mt-4 text-lg">{t.paymentOpenHint}</p>
          </>
        )}
      </div>
      <div className="lg:sticky lg:top-10 lg:self-start">
        {quote && (
          <div className="mb-8">
            <Totals
              sums={{ ...quote, taxMode: quote.taxRule.mode }}
              amount={quote.amount}
              label={t.toPay}
              locale={locale}
            />
          </div>
        )}
        <Button type="button" pending={pending} onClick={confirm} className="w-full">
          {pending
            ? audioMessages[locale].openingPayment
            : status === "unanswered"
              ? audioMessages[locale].tryAgain
              : action}
        </Button>
        {(refused || status === "unanswered") && (
          <p role="alert" className="mt-3 font-medium text-red-800">
            {audioMessages[locale][refused ? "purchaseRefused" : "purchaseUnanswered"]}
          </p>
        )}
        {cancelling === "failed" && (
          <p role="alert" className="mt-3 font-medium text-red-800">
            {t.cancelFailed}
          </p>
        )}
        {!quote && (
          <TextButton
            pending={pending || cancelling === "pending"}
            className="mt-2"
            onClick={cancel}
          >
            {t.cancelPayment}
          </TextButton>
        )}
        {quote && status !== "unanswered" && (
          <TextButton pending={pending} className="mt-2" onClick={() => onChange()}>
            {t.changeOrder}
          </TextButton>
        )}
      </div>
    </div>
  );
}
