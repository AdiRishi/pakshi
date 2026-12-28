import { type MandateMethod, ProviderUnclear, type SavedMethod } from "@repo/payments/provider";
import * as Effect from "effect/Effect";

import type { RazorpayApi } from "./api.ts";
import { type Payment, Token, TokenIds } from "./objects.ts";

export const mandateYears = 10;

/**
 * A mandate belongs to a customer. The first payment is in the reference because it knows the phone
 * number, which Pakshi doesn't keep and every later charge must name.
 */
export function partsOf({ reference }: SavedMethod) {
  const [customer = "", token = "", payment = ""] = reference.split("/");
  return { customer, token, payment };
}

const over = (reason: string) =>
  ({
    state: "revoked",
    reason: { because: "agreement_over", said: reason },
  }) as const;
const needsBuyer = { state: "needs_buyer" } as const;

/**
 * Razorpay's next step for each of these is a new mandate:
 * https://razorpay.com/docs/api/payments/recurring-payments/upi/create-subsequent-payments
 */
const needsNewMandate = new Set([
  "bank_account_invalid",
  "debit_declined",
  "debit_instrument_blocked",
  "invalid_token",
  "mandate_cancelled",
  "mandate_expired",
  "mandate_not_active",
  "mobile_number_invalid",
  "payer_account_has_changed",
  "remitter_account_dormant",
  "transaction_not_allowed",
  "umn_does_not_exist_payer",
]);
/** The buyer can still pay this one by themselves. */
const tooMuchOrPaused = new Set([
  "amount_does_not_match_mandate_amount",
  "mandate_debit_beyond_psp_amount_cap",
  "mandate_paused",
  "per_transaction_limit_exceeded",
  "transaction_limit_exceeded",
]);

/** What a reason for a failed charge says about the mandate. `null` if it can work next time. */
export function meaningOf(reason: string) {
  if (needsNewMandate.has(reason)) return over(reason);
  return tooMuchOrPaused.has(reason) ? needsBuyer : null;
}

type Mandate = typeof Token.Type;

/** Why a mandate can't be used now. `null` as the mandate means that somebody deleted it. */
export function troubleWith(mandate: Mandate | null) {
  const status = mandate ? mandate.recurring_details?.status : "deleted";
  if (
    status === "confirmed" &&
    mandate?.recurring &&
    (mandate.method === "upi" || mandate.method === "card")
  )
    return null;
  // The buyer can take a pause back, and the bank may still be working on a new mandate.
  if (status === "paused" || status === "initiated") return needsBuyer;
  return over(status ?? "no mandate");
}

export function mandates(api: RazorpayApi) {
  const pathOf = (customer: string, token: string) => `customers/${customer}/tokens/${token}`;

  const read = Effect.fnUntraced(function* (customer: string, token: string) {
    const result = yield* api.read(pathOf(customer, token), Token).pipe(
      Effect.catchTag(
        "RazorpayDeclined",
        Effect.fnUntraced(function* ({ message }) {
          // A bad request alone cannot confirm deletion. Check the customer's tokens.
          const { items } = yield* api.get(`customers/${customer}/tokens`, TokenIds);
          if (items.some((item) => item.id === token))
            return yield* new ProviderUnclear({ message, keyRefused: false });
          return null;
        }),
      ),
    );
    if (result && result.id !== token)
      return yield* new ProviderUnclear({
        message: "Razorpay returned a different mandate.",
        keyRefused: false,
      });
    return result;
  });
  const find = (saved: SavedMethod) => {
    const { customer, token } = partsOf(saved);
    return read(customer, token);
  };

  return {
    find,
    /** `null` if the buyer paid in a way that can't be used again. */
    savedBy: Effect.fnUntraced(function* (
      { id, customer_id: customer, token_id: token }: typeof Payment.Type,
      expected: MandateMethod,
    ) {
      if (!customer || !token) return null;
      const mandate = yield* read(customer, token);
      if (
        !mandate?.recurring ||
        mandate.method !== expected ||
        troubleWith(mandate)?.state === "revoked"
      )
        return null;
      const { method, card } = mandate;
      return {
        reference: `${customer}/${token}/${id}`,
        label: card ? `${card.network} ${card.last4}` : method === "upi" ? "UPI" : method,
      };
    }),
    /** https://razorpay.com/docs/api/payments/recurring-payments/upi/tokens#2-3-cancel-token */
    end: Effect.fnUntraced(function* (saved: SavedMethod) {
      const mandate = yield* find(saved);
      const status = mandate?.recurring_details?.status;
      if (!mandate || status === "cancelled" || status === "rejected") return;
      const { customer, token } = partsOf(saved);
      const path = pathOf(customer, token);
      // Deleting a UPI token hides it without cancelling the bank's mandate.
      if (status !== "cancellation_initiated") {
        yield* (mandate.method === "upi" ? api.put(`${path}/cancel`) : api.remove(path)).pipe(
          Effect.catchTag("RazorpayDeclined", ({ message }) =>
            Effect.fail(new ProviderUnclear({ message, keyRefused: false })),
          ),
        );
        const current = yield* find(saved);
        if (!current || current.recurring_details?.status === "cancelled") return;
      }
      return yield* new ProviderUnclear({
        message: "Razorpay has not confirmed mandate cancellation.",
        keyRefused: false,
      });
    }),
  };
}
