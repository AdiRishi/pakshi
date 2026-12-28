import type { Said } from "@repo/definition/texts";
import { readerFor } from "@repo/module/runtime";
import { checkingPayment, payAtOnce } from "@repo/payments";
import * as Effect from "effect/Effect";

import { orderUrl } from "../order-page/url.ts";
import type { OrderRow } from "../orders/rows.ts";
import { forVisitors } from "../texts/index.ts";
import { check } from "./answers.ts";
import type { Look } from "./draft.ts";
import { sayNone } from "./no-delivery.ts";
import { askForMoney, placeWithCash } from "./pay.ts";
import { offers, reviewMark } from "./quote.ts";

const problem = Effect.fnUntraced(function* (paymentId: string | null, trouble: Said) {
  const url = paymentId && (yield* checkingPayment(paymentId));
  return url ? { url } : { trouble };
});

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
  const reviewing = seen === (yield* reviewMark(choice.seen));
  if (!reviewing && seen !== choice.seen) {
    // Without scripts, a page has the total of the delivery that was chosen before.
    const isOther = offers(quote, seen);
    const amount = { minorUnits: choice.total, currency: quote.currency };
    const now = said("totalNow", { delivery: delivery.name, amount });
    return { trouble: isOther ? now : said("changed") };
  }
  if (reviewing ? !acceptedChanges : quote.requiresAcceptance) return { trouble: said("changed") };
  if (payBy === "cash") {
    const placed = yield* placeWithCash(order, quote, checked.answers).pipe(
      Effect.catchTag("Refusal", (refusal) => Effect.succeed(refusal)),
    );
    if (typeof placed === "boolean") return { url: yield* orderUrl(order) };
    return yield* problem(order.payment_id, said("changed"));
  }
  const payment = yield* askForMoney(order, quote, checked.answers).pipe(
    Effect.catchTag("Refusal", (refusal) => Effect.succeed(refusal)),
  );
  // They have paid it in another tab.
  if (payment === null) return { url: yield* orderUrl(order) };
  // Somebody else was faster, or a provider doesn't take so little.
  if (!("id" in payment))
    return yield* problem(
      order.payment_id,
      said(payment.code === "invalid" ? "tooLittle" : "changed"),
    );
  const paying = yield* payAtOnce({ id: payment.id, amount: payment.amount });
  if ("url" in paying) return { url: new URL(paying.url) };
  return yield* problem(payment.id, paying.trouble);
});
