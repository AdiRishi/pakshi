import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** Only what Pakshi reads. The names are Razorpay's: https://razorpay.com/docs/api */

const OurNotes = Schema.Struct({
  pakshi_checkout: Schema.optionalKey(Schema.String),
  pakshi_mandate: Schema.optionalKey(Schema.String),
  pakshi_charge: Schema.optionalKey(Schema.String),
  pakshi_quoted_at: Schema.optionalKey(Schema.Json),
  pakshi_refund: Schema.optionalKey(Schema.String),
});
/** Razorpay writes empty notes as a list. */
const Notes = Schema.Union([OurNotes, Schema.Array(Schema.Unknown)]);

/** What Pakshi noted on an order, a payment or a refund. */
export const ourNotes = (notes: typeof Notes.Type): typeof OurNotes.Type =>
  "length" in notes ? {} : notes;

const listOf = <S extends Schema.Constraint>(item: S) =>
  Schema.Struct({ items: Schema.Array(item) });

export const Order = Schema.Struct({
  id: Schema.String,
  amount: Schema.Int,
  currency: Schema.String,
  receipt: Schema.NullOr(Schema.String),
  status: Schema.String,
  customer_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
  notes: Schema.optionalKey(Notes),
});
export const Orders = listOf(Order);

export const Payment = Schema.Struct({
  order_id: Schema.NullOr(Schema.String),
  currency: Schema.String,
  id: Schema.String,
  amount: Schema.Int,
  status: Schema.String,
  /** Stays true after a refund. */
  captured: Schema.NullOr(Schema.Boolean),
  created_at: Schema.Int,
  email: Schema.NullOr(Schema.String),
  /** The buyer's phone number, which every later charge must name. */
  contact: Schema.NullOr(Schema.String),
  customer_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
  token_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
  error_reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
  error_description: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export const Payments = listOf(Payment);
export const Payers = listOf(
  Schema.Struct({
    id: Schema.String,
    captured: Payment.fields.captured,
    amount: Payment.fields.amount,
    currency: Payment.fields.currency,
    order_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
    email: Schema.NullOr(Schema.String),
  }),
);

export const Customer = Schema.Struct({ id: Schema.String });

/** A mandate. https://razorpay.com/docs/api/payments/recurring-payments/upi/tokens */
export const Token = Schema.Struct({
  id: Schema.String,
  method: Schema.String,
  card: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ last4: Schema.String, network: Schema.String })),
  ),
  recurring: Schema.Boolean,
  recurring_details: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ status: Schema.NullOr(Schema.String) })),
  ),
});

export const TokenIds = listOf(Schema.Struct({ id: Schema.String }));

export const Refund = Schema.Struct({
  receipt: Schema.optionalKey(Schema.NullOr(Schema.String)),
  payment_id: Schema.String,
  id: Schema.String,
  amount: Schema.Int,
  currency: Schema.String,
  created_at: Schema.Int,
  status: Schema.String,
  notes: Notes,
});
export const Refunds = listOf(Refund);
export const TakenFrom = listOf(Schema.Struct({ payment_id: Schema.String }));

const Deduction = Schema.Struct({
  deduction_source_type: Schema.optionalKey(Schema.String),
  deduction_source_id: Schema.optionalKey(Schema.String),
});
export const Dispute = Schema.Struct({
  lifecycle: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        change: Schema.Struct({ new: Deduction }),
      }),
    ),
  ),
  id: Schema.String,
  payment_id: Schema.String,
  amount: Schema.Int,
  currency: Schema.String,
  amount_deducted: Schema.optionalKey(Schema.Int),
  base_currency: Schema.optionalKey(Schema.String),
  created_at: Schema.Int,
  status: Schema.String,
});
export const Disputes = Schema.Struct({
  has_more: Schema.optionalKey(Schema.Boolean),
  // Razorpay leaves an empty list out.
  items: Schema.optionalKey(Schema.Array(Dispute)),
});

const About = Schema.Struct({ entity: Schema.Struct({ notes: Notes }) });
const OfPayment = Schema.Struct({
  entity: Schema.Struct({ payment_id: Schema.String, notes: Schema.optionalKey(Notes) }),
});
const Event = Schema.Struct({
  account_id: Schema.String,
  payload: Schema.Struct({
    order: Schema.optionalKey(About),
    payment: Schema.optionalKey(About),
    refund: Schema.optionalKey(OfPayment),
    dispute: Schema.optionalKey(OfPayment),
  }),
});
export const decodeEvent = Schema.decodeUnknownOption(Schema.fromJsonString(Event));

export const ErrorAnswer = Schema.Struct({
  error: Schema.Struct({
    code: Schema.String,
    description: Schema.optionalKey(Schema.NullOr(Schema.String)),
    reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
});
const decodeError = Schema.decodeOption(Schema.fromJsonString(ErrorAnswer));
export const reasonIn = (text: string) =>
  Option.getOrNull(decodeError(text))?.error.description ?? null;

/** https://razorpay.com/docs/api/settlements/fetch-recon */
export const Reconciled = listOf(
  Schema.Struct({
    entity_id: Schema.String,
    type: Schema.String,
    debit: Schema.Int,
    credit: Schema.Int,
    /** With the tax on it. */
    fee: Schema.Int,
    currency: Schema.String,
    description: Schema.NullOr(Schema.String),
    /** Of a refund. A payment is the entity itself. */
    payment_id: Schema.NullOr(Schema.String),
    dispute_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
    settlement_id: Schema.NullOr(Schema.String),
    /** The number on the bank statement. */
    settlement_utr: Schema.NullOr(Schema.String),
    settled_at: Schema.NullOr(Schema.Int),
  }),
);
