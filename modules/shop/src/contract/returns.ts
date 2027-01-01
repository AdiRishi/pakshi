import { WireMoney } from "@repo/definition/schema";
import { operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

const id = Schema.NonEmptyString;
const text = Schema.NullOr(Schema.String);
const source = Schema.Literals(["buyer", "carrier"]);
export const Origin = Schema.Literals(["buyer", "carrier", "shelf"]);
export const Resolution = Schema.NullOr(Schema.Literals(["refund", "exchange", "cancelled"]));
export const Things = Schema.Array(
  Schema.Struct({
    line: id,
    quantity: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
    /** Only sellable pieces go back into stock. */
    restock: Schema.Boolean,
  }),
).check(Schema.isMinLength(1));

const Count = Schema.Int.check(Schema.isGreaterThan(0));
const Requested = Schema.Struct({ line: id, quantity: Count });
const RequestedItems = Schema.Array(Requested).check(Schema.isMinLength(1));
/** Staff may undo dispatch and edit or remove the original order line. */
export const RequestedThing = Schema.Struct({
  ...Requested.fields,
  title: Schema.String,
  options: Schema.Record(Schema.String, Schema.String),
});
export const requestFields = {
  once: id.check(Schema.isMaxLength(100)),
  parcel: Count,
  things: RequestedItems,
  reason: id,
  shipping: id,
  /** The amount shown to the buyer, in minor units of the order currency. */
  deduction: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
};
export const RequestState = Schema.Literals(["pending", "approved", "declined", "received"]);
export const ReturnRequests = Schema.Struct({
  offers: Schema.Array(Schema.Struct({ parcel: Count, things: RequestedItems })),
  reasons: Schema.Array(id),
  shipping: Schema.Array(Schema.Struct({ name: id, deduction: WireMoney })),
  automatic: Schema.Boolean,
  requests: Schema.Array(
    Schema.Struct({
      id,
      parcel: Count,
      reason: id,
      shipping: id,
      deduction: WireMoney,
      state: RequestState,
      message: text,
      things: Schema.Array(
        Schema.Struct({
          ...RequestedThing.fields,
          received: Schema.Int,
          damaged: Schema.Int,
          outstanding: Schema.Int,
        }),
      ),
    }),
  ),
});
export type ReturnRequests = typeof ReturnRequests.Type;

const review = {
  id,
  for: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("return"), inspection: id }),
    Schema.Struct({ kind: Schema.Literal("goodwill"), payment: id, amount: WireMoney }),
  ]),
};
const refunding = { business: true, staff: { can: "payments.refund" } } as const;
export const RefundCredits = Schema.Array(
  Schema.Struct({
    /** Null until the original issuer assigns a number. */
    number: text,
    amount: WireMoney,
    tax: WireMoney,
  }),
);
const totals = {
  credits: RefundCredits,
  amount: WireMoney,
  /** The part that reduces the invoiced sale after applying any credit already issued. */
  creditAmount: WireMoney,
  tax: WireMoney,
};
const part = { payment: id, amount: WireMoney };
export const RefundParts = Schema.Array(
  Schema.Struct({ ...part, byHandAt: text, wasByHand: Schema.Boolean }),
);
const saved = Schema.Struct({ id });

export const returnOperations = {
  request_return: operation({
    says: "Record a return request on the buyer's behalf for items in one parcel.",
    input: { id, ...requestFields },
    output: saved,
    who: { business: true, staff: { can: "orders.edit" } },
    thing: "order",
  }),
  decide_return: operation({
    says: "Approve a pending return request with instructions, decline it, or close an approved one whose remaining items are not coming back. No goods or money move.",
    input: {
      id,
      request: id,
      /** `closed` ends an approved request. The others answer one that is still pending. */
      decision: Schema.Literals(["approved", "declined", "closed"]),
      message: id.check(Schema.isTrimmed(), Schema.isMaxLength(2000)),
    },
    output: Schema.Void,
    who: { business: true, staff: { can: "orders.edit" } },
    thing: "order",
  }),
  inspect_return: operation({
    says: "Receive items from one parcel. Record the condition of every unit without moving money.",
    input: {
      id,
      once: id,
      revision: Schema.Int,
      from: source,
      parcel: Schema.Int,
      things: Things,
      /** The approved request for these items. Omit for direct inspection. */
      request: Schema.optionalKey(id),
      /** Active receiving location for buyer returns. Defaults to main. */
      location: Schema.optionalKey(id),
    },
    output: saved,
    who: { business: true, staff: { can: "orders.edit" } },
    thing: "order",
    recorded: "once",
  }),
  review_refund: operation({
    says: "Check what can go back to each original payment and how much tax the credit includes.",
    input: review,
    output: Schema.Struct({
      seen: id,
      shippingDeduction: Schema.optionalKey(WireMoney),
      ...totals,
      parts: RefundParts,
    }),
    who: refunding,
    reads: true,
    waits: true,
  }),
  approve_refund: operation({
    says: "Reserve every part of the reviewed refund and credit the order once.",
    input: { ...review, seen: id, once: id },
    output: saved,
    who: refunding,
    thing: "order",
    waits: true,
    recorded: "once",
  }),
  refunds: operation({
    says: "Refunds approved for this order, with the payment provider's outcome for each part.",
    input: { id },
    output: Schema.Array(
      Schema.Struct({
        id,
        /** The decision on each original payment in money.payment. */
        approval: id,
        inspection: text,
        at: Schema.Int,
        ...totals,
        parts: Schema.Array(
          Schema.Struct({
            ...part,
            refund: id,
            state: Schema.Literals(["pending", "confirmed", "refused", "by_hand"]),
            nextCheckAt: Schema.NullOr(Schema.Int),
          }),
        ),
      }),
    ),
    who: { business: true, staff: { can: "orders.read" } },
    reads: true,
  }),
  check_refund: operation({
    says: "Check one pending refund with its provider without sending money.",
    input: { id, refund: id },
    output: Schema.Void,
    who: refunding,
    thing: "order",
    waits: true,
  }),
  retry_refund: operation({
    says: "Retry only the part the provider refused.",
    input: { id, refund: id },
    output: Schema.Void,
    who: refunding,
    thing: "order",
  }),
};
