import type { SavedMethod } from "@repo/payments/provider";
import * as Effect from "effect/Effect";

import type { RazorpayApi } from "./api.ts";
import { type Payment, Token } from "./objects.ts";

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
    reason: `The buyer or the bank ended the agreement (${reason}).`,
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
  if (status === "confirmed") return null;
  // The buyer can take a pause back, and the bank may still be working on a new mandate.
  if (status === "paused" || status === "initiated") return needsBuyer;
  return over(status ?? "no mandate");
}

export function mandates(api: RazorpayApi) {
  const pathOf = (customer: string, token: string) => `customers/${customer}/tokens/${token}`;

  const find = (saved: SavedMethod) => {
    const { customer, token } = partsOf(saved);
    return api.find(pathOf(customer, token), Token);
  };

  return {
    find,
    /** `null` if the buyer paid in a way that can't be used again. */
    savedBy: Effect.fnUntraced(function* ({
      id,
      customer_id: customer,
      token_id: token,
    }: typeof Payment.Type) {
      if (!customer || !token) return null;
      const mandate = yield* api.find(pathOf(customer, token), Token);
      if (!mandate?.recurring || mandate.recurring_details?.status === "rejected") return null;
      const { method, card } = mandate;
      return {
        reference: `${customer}/${token}/${id}`,
        label: card ? `${card.network} ${card.last4}` : method === "upi" ? "UPI" : method,
      };
    }),
    /** https://razorpay.com/docs/api/payments/recurring-payments/upi/tokens#2-3-cancel-token */
    end: Effect.fnUntraced(function* (saved: SavedMethod) {
      const mandate = yield* find(saved);
      if (!mandate) return;
      const { customer, token } = partsOf(saved);
      const path = pathOf(customer, token);
      // Deleting a card's token cancels its mandate. For UPI it would only hide the mandate.
      yield* (mandate.method === "upi" ? api.put(`${path}/cancel`) : api.remove(path)).pipe(
        // It is over already.
        Effect.catchTag("RazorpayDeclined", () => Effect.void),
      );
    }),
  };
}
