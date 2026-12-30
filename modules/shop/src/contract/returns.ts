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
  inspect_return: operation({
    says: "Receive items from one parcel. Record the condition of every unit without moving money.",
    input: { id, once: id, revision: Schema.Int, from: source, parcel: Schema.Int, things: Things },
    output: saved,
    who: { business: true, staff: { can: "orders.edit" } },
    thing: "order",
  }),
  review_refund: operation({
    says: "Check what can go back to each original payment and how much tax the credit includes.",
    input: review,
    output: Schema.Struct({
      seen: id,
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
