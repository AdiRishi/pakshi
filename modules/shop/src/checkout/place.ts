import { readerFor } from "@repo/module/runtime";
import { payAtOnce } from "@repo/payments";
import * as Effect from "effect/Effect";

import { orderUrl } from "../order-page/url.ts";
import type { OrderRow } from "../orders/rows.ts";
import { forVisitors } from "../texts/index.ts";
import { check } from "./answers.ts";
import type { Look } from "./draft.ts";
import { sayNone } from "./no-delivery.ts";
import { askForMoney, placeWithCash } from "./pay.ts";
import { offers } from "./quote.ts";

/**
 * Asks for the money of an order, once nothing is missing and the buyer has seen what it costs. `seen`
 * is that of the delivery that the page showed. It gives the address where the buyer goes on, or the
 * mistakes, or `trouble`, which says why nothing was charged.
 */
export const placeOrder = Effect.fnUntraced(function* (
  order: OrderRow,
  { quote, typed, place, outsideMarket }: Look,
  seen: string,
  acceptedChanges = false,
) {
  const reader = yield* readerFor(order.language);
  const { said } = forVisitors;
  if (outsideMarket) return { trouble: said("changed") };
  const checked = check(typed, quote, place, forVisitors.in(reader));
  if ("mistakes" in checked)
    return Object.keys(checked.mistakes).length ? checked : { trouble: sayNone(quote, reader) };
  const { delivery, payBy } = checked.answers;
  const choice = payBy === "cash" && delivery.cash ? delivery.cash : delivery;
  if (seen !== choice.seen) {
    // Without scripts, a page has the total of the delivery that was chosen before.
    const isOther = offers(quote, seen);
    const amount = { minorUnits: choice.total, currency: quote.currency };
    const now = said("totalNow", { delivery: delivery.name, amount });
    return { trouble: isOther ? now : said("changed") };
  }
  if (quote.requiresAcceptance && !acceptedChanges) return { trouble: said("changed") };
  if (payBy === "cash") {
    const placed = yield* placeWithCash(order, quote, checked.answers).pipe(
      Effect.catchTag("Refusal", (refusal) => Effect.succeed(refusal)),
    );
    return typeof placed === "boolean"
      ? { url: yield* orderUrl(order) }
      : { trouble: said("changed") };
  }
  const payment = yield* askForMoney(order, quote, checked.answers).pipe(
    Effect.catchTag("Refusal", (refusal) => Effect.succeed(refusal)),
  );
  // They have paid it in another tab.
  if (payment === null) return { url: yield* orderUrl(order) };
  // Somebody else was faster, or a provider doesn't take so little.
  if (!("id" in payment))
    return { trouble: said(payment.code === "invalid" ? "tooLittle" : "changed") };
  const paying = yield* payAtOnce({ id: payment.id, amount: payment.amount });
  return "trouble" in paying ? paying : { url: new URL(paying.url) };
});
