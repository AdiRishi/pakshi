import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { continueAsGuest } from "./files";
import type { Locale } from "./locale";
import type { OfferId } from "./offers";
import { type LoggedPurchase, openPurchase, updatePurchase } from "./purchase-log";
import { type confirmBasket, startPurchase } from "./purchases";

type Reply = Awaited<ReturnType<typeof confirmBasket>>;
type Refusal = Exclude<Reply, { status: "ready" | "pending" | "expired" | "paid" }>;

type Status = "idle" | "pending" | "unanswered";

/** Sends the visitor to the payment page, or to the receipt if there is nothing left to pay. */
export function usePayment(locale: Locale) {
  const navigate = useNavigate();
  const [status, setStatus] = useState<Status>("idle");

  // The browser can restore this page as it was when the visitor left to pay.
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) setStatus("idle");
    };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);

  interface Payment {
    open: () => LoggedPurchase;
    send: (purchase: LoggedPurchase) => Promise<Reply>;
    onRefused: (refusal: Refusal) => void;
  }

  async function attempt({ open, send, onRefused }: Payment) {
    await continueAsGuest();
    let purchase = open();
    let reply = await send(purchase);
    if (reply.status === "expired" && purchase.kind !== "basket") {
      // The visitor pressed Buy, and the last attempt can no longer be paid.
      updatePurchase(purchase.id, { settled: "expired" });
      purchase = open();
      reply = await send(purchase);
    }
    if (reply.status === "rejected") updatePurchase(purchase.id, { settled: "expired" });
    if (reply.status === "rejected" || !("checkoutId" in reply)) {
      setStatus("idle");
      return onRefused(reply);
    }
    updatePurchase(purchase.id, { checkoutId: reply.checkoutId });
    if (reply.status === "ready") window.location.assign(reply.url);
    else await navigate({ to: "/$locale/checkout", params: { locale } });
  }

  function pay(payment: Payment) {
    if (status === "pending") return;
    setStatus("pending");
    attempt(payment).catch(() => setStatus("unanswered"));
  }

  return { status, pay };
}

interface Order {
  offer: OfferId;
  /** Null for a guest. */
  visitorId: string | null;
  agreementId?: string;
}

export function useOffer(locale: Locale, onSignedOut?: () => void) {
  const { status, pay } = usePayment(locale);
  const [refused, setRefused] = useState(false);

  function buy({ offer, visitorId, agreementId }: Order) {
    setRefused(false);
    pay({
      open: () =>
        openPurchase({
          slot: [visitorId ?? "guest", offer, agreementId].filter(Boolean).join("/"),
          kind: offer,
          locale,
        }),
      send: ({ id }) => startPurchase({ data: { offer, idempotencyKey: id, agreementId } }),
      onRefused({ status: reason }) {
        if (reason === "forbidden" && onSignedOut) onSignedOut();
        else setRefused(true);
      },
    });
  }

  return { status: refused ? ("refused" as const) : status, buy };
}
