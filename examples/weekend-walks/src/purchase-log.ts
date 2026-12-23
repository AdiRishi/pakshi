import { z } from "zod";

import { locales } from "./locale.ts";

const entry = z.object({
  /** Identifies the purchase across retries. A basket uses the quote the buyer accepted. */
  id: z.string(),
  /** Tells apart purchases that can be open at the same time. */
  slot: z.string(),
  kind: z.enum(["harbour-audio", "library-monthly", "printed-map", "basket"]),
  locale: z.enum(locales),
  checkoutId: z.string().optional(),
  /** Set once the payment is complete or can no longer be made. */
  settled: z.enum(["paid", "expired"]).optional(),
});

export type LoggedPurchase = z.infer<typeof entry>;

const storageKey = "weekend-walks-purchases";
const limit = 20;
const none: readonly LoggedPurchase[] = [];
const listeners = new Set<() => void>();
let shown: { text: string; purchases: readonly LoggedPurchase[] } | undefined;

/** The newest purchase comes last. */
export function readPurchases() {
  const text = localStorage.getItem(storageKey);
  if (!text) return none;
  if (shown?.text !== text) shown = { text, purchases: z.array(entry).parse(JSON.parse(text)) };
  return shown.purchases;
}

export function noPurchases() {
  return null;
}

export function watchPurchases(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function write(purchases: readonly LoggedPurchase[]) {
  // An open purchase still needs its key, so only finished ones make room.
  const spare = purchases.filter(({ settled }) => settled).slice(0, -limit);
  localStorage.setItem(
    storageKey,
    JSON.stringify(purchases.filter((purchase) => !spare.includes(purchase))),
  );
  for (const listener of listeners) listener();
}

/** Returns the open purchase for this slot, so a retry can't pay for the same thing twice. */
export function openPurchase(
  { slot, kind, locale }: Pick<LoggedPurchase, "slot" | "kind" | "locale">,
  newId: () => string = () => crypto.randomUUID(),
): LoggedPurchase {
  const purchases = readPurchases();
  const open = purchases.find((purchase) => purchase.slot === slot && !purchase.settled);
  const purchase = open ? { ...open, locale } : { id: newId(), slot, kind, locale };
  write([...purchases.filter(({ id }) => id !== purchase.id), purchase]);
  return purchase;
}

export function updatePurchase(
  id: string,
  changes: Pick<LoggedPurchase, "checkoutId" | "settled">,
) {
  write(
    readPurchases().map((purchase) =>
      purchase.id === id ? { ...purchase, ...changes } : purchase,
    ),
  );
}
