import {
  type Agreement,
  mandateMethods,
  type Checkout,
  type Opened,
  ProviderRefused,
  ProviderUnclear,
  type Standing,
} from "@repo/payments/provider";
import { quoteMetadata } from "@repo/payments/provider-tools";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { type RazorpayApi, refused } from "./api.ts";
import { least, mostWithoutBuyer, ours, theirs } from "./currencies.ts";
import { type mandates, mandateYears } from "./mandates.ts";
import { Customer, ourNotes } from "./objects.ts";
import type { orders } from "./orders.ts";

/**
 * A bank can answer days later, and Razorpay asks it for five days. We take such a payment as long as
 * Razorpay allows: https://razorpay.com/docs/payments/payments/capture-settings/api
 */
const captureWindow = Duration.days(5);
const takeLatePayments = {
  capture: "automatic",
  capture_options: {
    automatic_expiry_period: Duration.toMinutes(captureWindow),
    manual_expiry_period: Duration.toMinutes(captureWindow),
    refund_speed: "normal",
  },
};

/** Razorpay's rule for a name. It refuses many real ones, and then it does without. */
const allowedName = /^[A-Za-z\d][A-Za-z\d .'/@&_()-]{1,98}[A-Za-z\d.)]$/u;

const mandateSeconds = Duration.toSeconds({ days: mandateYears * 365 });

/**
 * What the buyer allows. "as_presented" means whenever we ask: "monthly" would let the bank refuse a
 * renewal that falls in the same calendar month as the payment before it, or a change of plan.
 */
const mandateFor = ({ amount, expiresAt }: Checkout, { most, description }: Agreement) => ({
  token: {
    // Razorpay refuses a first payment above the most, for example with a fee for joining.
    max_amount: Math.max(theirs(amount), Math.min(theirs(most), mostWithoutBuyer(amount.currency))),
    expire_at: Math.floor(expiresAt.getTime() / 1000) + mandateSeconds,
    frequency: "as_presented",
  },
  // UPI apps show it, up to 50 characters without special ones.
  description: description
    .replaceAll(/[^\p{L}\p{M}\d .,-]/gu, "")
    .trim()
    .slice(0, 50),
});

const customerFor = (api: RazorpayApi, buyer: Checkout["buyer"]) =>
  api
    .post("customers", Customer, {
      // With "0", Razorpay gives the customer that has this address already.
      fail_existing: "0",
      ...(buyer.email !== null && { email: buyer.email }),
      ...(buyer.name !== null && allowedName.test(buyer.name) && { name: buyer.name }),
    })
    .pipe(
      Effect.map(({ id }) => id),
      Effect.catchTag("RazorpayDeclined", (declined) => Effect.fail(refused(declined))),
    );

export function checkouts(
  api: RazorpayApi,
  keyId: Redacted.Redacted,
  order: ReturnType<typeof orders>,
  mandate: ReturnType<typeof mandates>,
) {
  const look = Effect.fn("Razorpay.look")(function* (
    checkout: Checkout,
  ): Effect.fn.Return<Standing | null, ProviderUnclear> {
    const known = yield* order.find(checkout.id);
    if (!known) return null;
    const payments = yield* order.paymentsOf(known);
    const paid = payments.find(({ captured }) => captured);
    if (paid)
      return {
        state: "paid",
        amount: ours(paid.amount, paid.currency),
        at: new Date(paid.created_at * 1000),
        reference: paid.id,
        method:
          checkout.agreement && mostWithoutBuyer(checkout.amount.currency) > 0
            ? yield* mandate.savedBy(paid, checkout.mandateMethod ?? mandateMethods[0])
            : null,
      };
    // A declined card leaves the order open, so the buyer can try again.
    return payments.some(({ status }) => status === "authorized")
      ? { state: "processing" }
      : { state: "open" };
  });

  return {
    open: Effect.fn("Razorpay.open")(function* (
      checkout: Checkout,
    ): Effect.fn.Return<Opened, ProviderRefused | ProviderUnclear> {
      const { id, amount, buyer, lines, expiresAt } = checkout;
      const agreement = mostWithoutBuyer(amount.currency) > 0 ? checkout.agreement : null;
      if (amount.minorUnits < least(amount.currency))
        return yield* new ProviderRefused({
          message:
            "Razorpay takes no less than ₹1, also when a card or a UPI account is only saved for later.",
        });
      const left = Math.floor((expiresAt.getTime() - (yield* Clock.currentTimeMillis)) / 1000);
      if (left <= 0) return yield* new ProviderRefused({ message: "The time to pay is over." });

      const method = agreement ? (checkout.mandateMethod ?? mandateMethods[0]) : undefined;
      const customer = agreement ? yield* customerFor(api, buyer) : null;
      const known = yield* order.make(id, amount, {
        payment: takeLatePayments,
        notes: {
          pakshi_checkout: id,
          ...quoteMetadata(checkout),
          ...(method && { pakshi_mandate: method }),
        },
        ...(agreement &&
          method && {
            method,
            ...mandateFor(checkout, agreement),
            customer_id: customer,
          }),
      });
      if (ourNotes(known.notes ?? {}).pakshi_mandate !== method)
        return yield* new ProviderUnclear({
          message: "Razorpay did not confirm the selected mandate method.",
          keyRefused: false,
        });
      if (known.customer_id && known.customer_id !== customer)
        return yield* new ProviderUnclear({
          message: "Razorpay returned a different customer.",
          keyRefused: false,
        });
      if (known.status === "paid")
        return yield* new ProviderUnclear({
          message: "The buyer has already paid this order.",
          keyRefused: false,
        });
      const entrance = {
        kind: "script",
        script: "razorpay",
        options: {
          key: Redacted.value(keyId),
          order_id: known.id,
          amount: known.amount,
          currency: known.currency,
          description: lines.map(({ title }) => title).join(", "),
          prefill: { name: buyer.name, email: buyer.email },
          // Razorpay's form closes itself, because an order never does.
          timeout: left,
          ...(agreement && { customer_id: customer, recurring: "1" }),
        },
      } as const;
      return { entrance, reference: null };
    }),
    look,
    /** Razorpay can't close an order: https://github.com/razorpay/razorpay-node/issues/426 */
    close: Effect.fn("Razorpay.close")(function* (
      checkout: Checkout,
    ): Effect.fn.Return<Standing, ProviderUnclear> {
      const standing = yield* look(checkout);
      if (!standing) return { state: "failed", reason: { because: "nobody_paid", said: null } };
      if (standing.state !== "open") return standing;
      const lateUntil = new Date(checkout.expiresAt.getTime() + Duration.toMillis(captureWindow));
      return { state: "abandoned", lateUntil };
    }),
  };
}
