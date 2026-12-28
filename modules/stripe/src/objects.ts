import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** Only what Pakshi reads. The names are Stripe's: https://docs.stripe.com/api */

export const Names = Schema.NullOr(Schema.Record(Schema.String, Schema.String));

const Failure = Schema.Struct({
  code: Schema.optionalKey(Schema.String),
  decline_code: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

export const PaymentMethod = Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  /** `null` if it can't be used again. */
  customer: Schema.NullOr(Schema.String),
  card: Schema.optionalKey(Schema.Struct({ brand: Schema.String, last4: Schema.String })),
});

/** With `latest_charge` expanded. */
export const PaymentIntent = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  amount_received: Schema.Int,
  currency: Schema.String,
  metadata: Names,
  latest_charge: Schema.NullOr(Schema.Struct({ created: Schema.Int })),
  last_payment_error: Schema.NullOr(Failure),
});

/** With everything expanded that has fields here. */
export const CheckoutSession = Schema.Struct({
  metadata: Names,
  id: Schema.String,
  status: Schema.NullOr(Schema.Literals(["open", "complete", "expired"])),
  url: Schema.NullOr(Schema.String),
  amount_total: Schema.NullOr(Schema.Int),
  currency: Schema.NullOr(Schema.String),
  payment_intent: Schema.NullOr(
    Schema.Struct({ ...PaymentIntent.fields, payment_method: Schema.NullOr(PaymentMethod) }),
  ),
  setup_intent: Schema.NullOr(
    Schema.Struct({
      id: Schema.String,
      status: Schema.String,
      payment_method: Schema.NullOr(PaymentMethod),
      latest_attempt: Schema.NullOr(Schema.Struct({ created: Schema.Int })),
    }),
  ),
});

/** A session in a list, where little is expanded. */
export const ListedSession = Schema.Struct({
  id: Schema.String,
  status: CheckoutSession.fields.status,
  amount_total: CheckoutSession.fields.amount_total,
  currency: CheckoutSession.fields.currency,
  customer_details: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ email: Schema.NullOr(Schema.String) })),
  ),
  payment_intent: Schema.NullOr(Schema.String),
  metadata: Names,
});

export const ListedPayment = Schema.Struct({
  amount_received: Schema.Int,
  id: Schema.String,
  status: Schema.String,
  amount: Schema.Int,
  currency: Schema.String,
  metadata: Names,
});

export const TakenFrom = Schema.Struct({
  id: Schema.String,
  payment_intent: Schema.NullOr(Schema.String),
});

export const Refund = Schema.Struct({
  id: Schema.String,
  amount: Schema.Int,
  currency: Schema.String,
  created: Schema.Int,
  status: Schema.NullOr(Schema.String),
  failure_reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
  metadata: Names,
});

export const Dispute = Schema.Struct({
  id: Schema.String,
  amount: Schema.Int,
  currency: Schema.String,
  created: Schema.Int,
  status: Schema.String,
});

export const Account = Schema.Struct({ id: Schema.String });

export const WebhookEndpoint = Schema.Struct({
  description: Schema.NullOr(Schema.String),
  id: Schema.String,
  url: Schema.String,
  status: Schema.String,
  api_version: Schema.NullOr(Schema.String),
});

export const CreatedEndpoint = Schema.Struct({
  ...WebhookEndpoint.fields,
  secret: Schema.NonEmptyString,
});

const Event = Schema.Struct({
  data: Schema.Struct({
    object: Schema.Struct({
      metadata: Schema.optionalKey(Names),
      parent: Schema.optionalKey(
        Schema.NullOr(
          Schema.Struct({
            subscription_details: Schema.optionalKey(
              Schema.NullOr(Schema.Struct({ metadata: Names })),
            ),
          }),
        ),
      ),
      payment_intent: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
  }),
});
export const decodeEvent = Schema.decodeUnknownOption(Schema.fromJsonString(Event));

/** https://docs.stripe.com/api/errors */
export const ErrorAnswer = Schema.Struct({
  error: Schema.Struct({
    type: Schema.String,
    code: Schema.optionalKey(Schema.String),
    message: Schema.optionalKey(Schema.String),
    payment_intent: Schema.optionalKey(Schema.Struct({ id: Schema.String })),
  }),
});
const decodeError = Schema.decodeOption(Schema.fromJsonString(ErrorAnswer));
export const reasonIn = (text: string) =>
  Option.getOrNull(decodeError(text))?.error.message ?? null;

export const Payout = Schema.Struct({
  id: Schema.String,
  arrival_date: Schema.Int,
  reconciliation_status: Schema.String,
  /** Stripe only knows what was in a payout that it made by itself. */
  automatic: Schema.Boolean,
});
/** With what took it back expanded. https://docs.stripe.com/api/payouts/object */
export const FailedPayout = Schema.Struct({
  id: Schema.String,
  amount: Schema.Int,
  currency: Schema.String,
  arrival_date: Schema.Int,
  automatic: Schema.Boolean,
  failure_message: Schema.optionalKey(Schema.NullOr(Schema.String)),
  failure_balance_transaction: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ created: Schema.Int })),
  ),
});

/** With its source expanded. https://docs.stripe.com/api/balance_transactions/object */
export const BalanceTransaction = Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  amount: Schema.Int,
  fee: Schema.Int,
  currency: Schema.String,
  description: Schema.NullOr(Schema.String),
  source: Schema.NullOr(
    Schema.Struct({
      id: Schema.String,
      object: Schema.String,
      payment_intent: Schema.optionalKey(Schema.NullOr(Schema.String)),
      metadata: Schema.optionalKey(Names),
    }),
  ),
});
