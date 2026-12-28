import {
  type Charge,
  type ChargeStanding,
  ProviderRefused,
  ProviderUnclear,
  type SavedMethod,
} from "@repo/payments/provider";
import { hideSecrets } from "@repo/payments/provider-tools";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { type RazorpayApi, refused } from "./api.ts";
import { mostWithoutBuyer, ours } from "./currencies.ts";
import { type mandates, meaningOf, partsOf, troubleWith } from "./mandates.ts";
import { type Order, Payment } from "./objects.ts";
import type { orders } from "./orders.ts";

/**
 * A charge is an order and then a payment for it with the mandate. Razorpay tells the buyer a day
 * ahead, takes the money after that, and tries three more times by itself if it must:
 * https://razorpay.com/docs/api/payments/recurring-payments/upi/create-subsequent-payments
 */
export function charges(
  api: RazorpayApi,
  order: ReturnType<typeof orders>,
  mandate: ReturnType<typeof mandates>,
) {
  /** `null` if nobody has asked for the money yet. An order alone takes none. */
  const standingOf = Effect.fnUntraced(function* (
    { method }: Charge,
    known: typeof Order.Type,
  ): Effect.fn.Return<ChargeStanding | null, ProviderUnclear> {
    const payments = yield* order.paymentsOf(known);
    const paid = payments.find(({ captured }) => captured);
    if (paid)
      return {
        state: "paid",
        amount: ours(paid.amount, paid.currency),
        at: new Date(paid.created_at * 1000),
        reference: paid.id,
        method,
      };
    if (payments.some(({ status }) => status !== "failed")) return { state: "processing" };
    const failed = payments.at(-1);
    if (!failed) {
      if (known.status === "attempted")
        return yield* new ProviderUnclear({
          message: "Razorpay has an attempt but no payment details yet.",
          keyRefused: false,
        });
      return null;
    }
    const reason = failed.error_reason ?? "";
    const meaning = meaningOf(reason);
    if (meaning) return meaning;
    const current = yield* mandate.find(method);
    const trouble = troubleWith(current);
    if (trouble) return trouble;
    if (current?.method === "upi" && payments.length < 4)
      return yield* new ProviderUnclear({
        message: "Razorpay can still retry this UPI debit.",
        keyRefused: false,
      });
    return {
      state: "failed",
      reason: { because: "declined", said: hideSecrets(failed.error_description ?? reason) },
    };
  });

  return {
    charge: Effect.fn("Razorpay.charge")(function* (
      charge: Charge,
    ): Effect.fn.Return<ChargeStanding, ProviderRefused | ProviderUnclear> {
      const { id, amount, buyer, description, method } = charge;
      if (amount.minorUnits > mostWithoutBuyer(amount.currency)) return { state: "needs_buyer" };
      const known = yield* order.make(id, amount, {
        payment_capture: true,
        notes: { pakshi_charge: id },
      });
      const earlier = yield* standingOf(charge, known);
      if (earlier) return earlier;
      const current = yield* mandate.find(method);
      const trouble = troubleWith(current);
      if (trouble) return trouble;

      const { customer, token, payment } = partsOf(method);
      const first = yield* api.get(`payments/${payment}`, Payment);
      if (first.id !== payment || first.customer_id !== customer || first.token_id !== token)
        return yield* new ProviderUnclear({
          message: "Razorpay did not confirm the original authorization.",
          keyRefused: false,
        });
      const email = buyer.email ?? first.email;
      if (email === null || first.contact === null)
        return yield* new ProviderRefused({
          message: "Razorpay needs the buyer's email address and phone number for this charge.",
        });
      return yield* api
        .post("payments/create/recurring", Schema.Struct({ razorpay_payment_id: Schema.String }), {
          email,
          contact: first.contact,
          amount: known.amount,
          currency: known.currency,
          order_id: known.id,
          customer_id: customer,
          token,
          recurring: true,
          description,
          // The notice about a failed payment names only the payment.
          notes: { pakshi_charge: id },
          ...(current?.method === "upi" && { method: "upi" }),
        })
        .pipe(
          Effect.as({ state: "processing" } as const),
          Effect.catchTag("RazorpayDeclined", (declined) => {
            const meaning = meaningOf(declined.reason);
            return meaning ? Effect.succeed(meaning) : Effect.fail(refused(declined));
          }),
        );
    }),
    lookCharge: Effect.fn("Razorpay.lookCharge")(function* (charge: Charge) {
      const known = yield* order.find(charge.id);
      return known && (yield* standingOf(charge, known));
    }),
    forget: Effect.fn("Razorpay.forget")((method: SavedMethod) => mandate.end(method)),
  };
}
