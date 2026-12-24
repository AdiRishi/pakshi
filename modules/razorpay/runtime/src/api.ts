import * as Schema from "effect/Schema";

export const orderId = Schema.String.check(Schema.isPattern(/^order_[a-zA-Z0-9]+$/u));
export const linkId = Schema.String.check(Schema.isPattern(/^plink_[a-zA-Z0-9]+$/u));
export const paymentId = Schema.String.check(Schema.isPattern(/^pay_[a-zA-Z0-9]+$/u));
const refundId = Schema.String.check(Schema.isPattern(/^rfnd_[a-zA-Z0-9]+$/u));

export const createdOrder = Schema.Struct({ id: orderId });
export const createdLink = Schema.Struct({ id: linkId });

const terms = {
  amount: Schema.Natural,
  currency: Schema.NonEmptyString,
  amount_paid: Schema.Natural,
  status: Schema.NonEmptyString,
  notes: Schema.Struct({ pakshi_merchant: Schema.NonEmptyString }),
};

export const order = Schema.Struct({
  ...terms,
  id: orderId,
  entity: Schema.Literal("order"),
  receipt: Schema.NonEmptyString,
  amount_due: Schema.Natural,
  attempts: Schema.Natural,
});
export const link = Schema.Struct({
  ...terms,
  id: linkId,
  reference_id: Schema.NonEmptyString,
  accept_partial: Schema.Literal(false),
  short_url: Schema.String,
  order_id: Schema.optionalKey(Schema.NullOr(orderId)),
  payments: Schema.NullOr(
    Schema.Array(
      Schema.Struct({
        status: Schema.NonEmptyString,
        amount: Schema.Natural,
        payment_id: paymentId,
      }),
    ),
  ),
});
/** What an order and a payment link have in common. */
export const owned = Schema.Struct({ notes: terms.notes });
export const orders = Schema.Struct({
  items: Schema.Array(Schema.Struct({ id: orderId, receipt: Schema.NullOr(Schema.String) })),
});
export const links = Schema.Struct({
  payment_links: Schema.Array(
    Schema.Struct({ id: linkId, reference_id: Schema.NullOr(Schema.String) }),
  ),
});
export const payment = Schema.Struct({
  id: paymentId,
  entity: Schema.Literal("payment"),
  amount: Schema.Natural,
  currency: Schema.NonEmptyString,
  status: Schema.NonEmptyString,
  order_id: orderId,
  captured: Schema.Boolean,
  /** In seconds. Razorpay gives no date for the capture. A payment without this one still counts. */
  created_at: Schema.optionalKey(Schema.Natural),
});
export const payments = Schema.Struct({ items: Schema.Array(payment) });
export const refund = Schema.Struct({
  id: refundId,
  entity: Schema.Literal("refund"),
  amount: Schema.Natural,
  currency: Schema.NonEmptyString,
  payment_id: paymentId,
  receipt: Schema.optionalKey(Schema.NullOr(Schema.String)),
  status: Schema.NonEmptyString,
  created_at: Schema.optionalKey(Schema.Natural),
});
export const refunds = Schema.Struct({ items: Schema.Array(refund) });
export const disputes = Schema.Struct({
  has_more: Schema.optionalKey(Schema.Boolean),
  // Razorpay leaves the list out when it is empty.
  items: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: Schema.NonEmptyString,
        payment_id: paymentId,
        amount: Schema.Natural,
        currency: Schema.NonEmptyString,
        status: Schema.NonEmptyString,
        phase: Schema.NonEmptyString,
      }),
    ),
  ),
});

const failure = Schema.Struct({
  error: Schema.Struct({ description: Schema.optionalKey(Schema.String) }),
});
// Razorpay's refund errors have no reason code. The operation can be our own earlier request.
const busy = /operation is in progress/iu;

/** Razorpay evaluated this request and declined it. Other errors leave the outcome unknown. */
export class Refused extends Error {
  readonly description: string;
  constructor(description: string) {
    super("Razorpay refused the request.");
    this.description = description;
  }
}

export function razorpayApi(keyId: string, keySecret: string) {
  const authorization = "Basic " + btoa(keyId + ":" + keySecret);
  return async function request<S extends Schema.ConstraintDecoder<unknown>>(
    path: string,
    schema: S,
    body?: string,
    refundReference?: string,
  ): Promise<S["Type"]> {
    const headers = new Headers({ authorization, "content-type": "application/json" });
    if (refundReference) headers.set("X-Refund-Idempotency", refundReference);
    try {
      const response = await fetch("https://api.razorpay.com/v1/" + path, {
        method: body ? "POST" : "GET",
        headers,
        body: body ?? null,
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
      });
      if (response.status === 400) {
        const { description = "" } = Schema.decodeUnknownSync(failure)(await response.json()).error;
        if (!busy.test(description)) throw new Refused(description);
      }
      if (!response.ok) throw new Error("Razorpay request failed.");
      return Schema.decodeUnknownSync(schema)(await response.json());
    } catch (error) {
      if (error instanceof Refused) throw error;
      throw new Error("Could not verify the Razorpay response.");
    }
  };
}
