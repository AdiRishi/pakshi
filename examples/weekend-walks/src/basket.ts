import { useEffect, useRef, useState } from "react";

import { continueAsGuest } from "./files";
import { getPurchase } from "./purchases";
import { type Basket, type BasketChange, getBasket, saveBasket } from "./shop";

const storageKey = "weekend-walks-basket";

export type BasketContents = Pick<
  BasketChange,
  "lines" | "delivery" | "contact" | "discountCode" | "giftCardCode"
>;

/** Leaves a paid basket behind, so the next item starts a new one. */
export function forgetBasket() {
  localStorage.removeItem(storageKey);
}

async function loadBasket(): Promise<Basket | null> {
  const cartId = localStorage.getItem(storageKey);
  if (!cartId) return null;
  const basket = await getBasket({ data: { cartId } });
  if (!basket?.acceptedQuoteId) return basket;
  const purchase = await getPurchase({ data: { recovery: { quoteId: basket.acceptedQuoteId } } });
  if (purchase?.status !== "paid") return basket;
  forgetBasket();
  return null;
}

type Shown = { status: "loading" | "unavailable" } | { status: "ready"; basket: Basket | null };

export function useBasket() {
  const [shown, setShown] = useState<Shown>({ status: "loading" });
  const [saving, setSaving] = useState<"idle" | "pending" | "unanswered" | "refused">("idle");
  const unanswered = useRef<BasketChange | null>(null);
  const busy = useRef(false);

  function load() {
    loadBasket()
      .then((basket) => setShown({ status: "ready", basket }))
      .catch(() => setShown({ status: "unavailable" }));
  }

  useEffect(() => {
    load();
    // Another tab, or the payment page, can change the basket while this page is hidden.
    const refresh = () => {
      if (document.visibilityState === "visible" && !busy.current && !unanswered.current) load();
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, []);

  async function send(change: BasketChange) {
    unanswered.current = change;
    await continueAsGuest();
    const reply = await saveBasket({ data: change });
    unanswered.current = null;
    setShown({ status: "ready", basket: reply.basket });
    return reply;
  }

  async function run(work: () => Promise<{ status: string; basket: Basket | null }>) {
    if (busy.current) return null;
    busy.current = true;
    setSaving("pending");
    try {
      const { status, basket } = await work();
      setSaving(status === "saved" ? "idle" : "refused");
      return status === "saved" ? basket : null;
    } catch {
      setSaving("unanswered");
      return null;
    } finally {
      busy.current = false;
    }
  }

  /** Resolves to the saved basket, or null when it wasn't saved. */
  function save(edit: (contents: BasketContents) => BasketContents) {
    if (shown.status !== "ready" || unanswered.current) return Promise.resolve(null);
    const { basket } = shown;
    const cartId = localStorage.getItem(storageKey) ?? crypto.randomUUID();
    localStorage.setItem(storageKey, cartId);
    const apply = (to: Basket | null): BasketChange => ({
      ...edit({
        lines: [...(to?.lines ?? [])],
        delivery: to?.delivery,
        contact: to?.contact,
        discountCode: to?.discountCode,
      }),
      cartId,
      revision: to?.revision ?? null,
      idempotencyKey: crypto.randomUUID(),
    });
    return run(async () => {
      const reply = await send(apply(basket));
      // Another tab saved first. Make the same edit to what it saved.
      if (reply.status === "conflict" && !reply.basket?.acceptedQuoteId)
        return send(apply(reply.basket));
      return reply;
    });
  }

  function update(edit: (contents: BasketContents) => BasketContents) {
    save(edit).catch(reportError);
  }

  /** Repeats the save that got no reply, with the key it was first sent with. */
  function retry() {
    const change = unanswered.current;
    if (change) run(() => send(change)).catch(reportError);
  }

  return { shown, saving, save, update, retry, reload: load };
}
