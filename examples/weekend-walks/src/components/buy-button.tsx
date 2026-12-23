import { useHydrated } from "@tanstack/react-router";

import { audioMessages } from "../audio-messages";
import type { Locale } from "../locale";
import type { useOffer } from "../use-purchase";
import { quietButtonClass } from "./account-fields";
import { Button } from "./button";

interface BuyButtonProps {
  status: ReturnType<typeof useOffer>["status"];
  locale: Locale;
  quiet?: boolean;
  children: string;
  onBuy: () => void;
}

export function BuyButton({ status, locale, quiet = false, children, onBuy }: BuyButtonProps) {
  const t = audioMessages[locale];
  const hydrated = useHydrated();
  const pending = status === "pending";
  const label = pending ? t.openingPayment : status === "unanswered" ? t.tryAgain : children;
  return (
    <>
      {quiet ? (
        <button
          type="button"
          disabled={!hydrated}
          aria-disabled={pending}
          onClick={onBuy}
          className={`w-full ${quietButtonClass}`}
        >
          {label}
        </button>
      ) : (
        <Button
          type="button"
          disabled={!hydrated}
          pending={pending}
          onClick={onBuy}
          className="w-full"
        >
          {label}
        </Button>
      )}
      {(status === "unanswered" || status === "refused") && (
        <p role="alert" className="mt-3 font-medium text-red-800">
          {status === "refused" ? t.purchaseRefused : t.purchaseUnanswered}
        </p>
      )}
    </>
  );
}
