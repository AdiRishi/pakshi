import { operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

const summary = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      variant: Schema.String,
      title: Schema.String,
      options: Schema.Record(Schema.String, Schema.String),
      quantity: Schema.Int,
      price: Schema.Int,
      discount: Schema.Int,
      value: Schema.Int,
      tax: Schema.Int,
    }),
  ),
  delivery: Schema.Int,
  method: Schema.String,
  fee: Schema.Int,
  discount: Schema.Int,
  total: Schema.Int,
  tax: Schema.NullOr(Schema.Int),
});

export const EditTerms = Schema.Struct({
  currency: Schema.String,
  before: summary,
  after: summary,
  difference: Schema.Int,
  due: Schema.Int,
  credit: Schema.Int,
});
export const Proposal = Schema.Struct({
  ...EditTerms.fields,
  proposal: Schema.String,
  until: Schema.Int,
  status: Schema.Literals(["pending", "declined", "withdrawn", "accepted", "expired", "stale"]),
});
export const StaffProposal = Schema.Struct({
  ...Proposal.fields,
  at: Schema.Int,
  by: Schema.NullOr(Schema.String),
  decidedAt: Schema.NullOr(Schema.Int),
  decidedBy: Schema.NullOr(Schema.String),
  buyer: Schema.Boolean,
  reviewed: Schema.String,
});
const item = {
  variant: Schema.NonEmptyString,
  quantity: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10000 })),
};
const edit = {
  id: Schema.String,
  revision: Schema.Int,
  changes: Schema.Array(
    Schema.Struct({
      ...item,
      line: Schema.String,
      quantity: Schema.Union([Schema.Literal(0), item.quantity]),
    }),
  ).check(Schema.isMaxLength(100)),
  additions: Schema.Array(Schema.Struct(item)).check(Schema.isMaxLength(100)),
};
const who = { business: true, staff: { can: "orders.edit" } } as const;
const confirm = Schema.Struct({
  kind: Schema.Literal("confirm"),
  buyerApproved: Schema.Literal(true),
});
export const editOperations = {
  review_edit: operation({
    says: "Quote changes and additions together. Use zero to remove an outstanding line. Amounts are in minor units.",
    input: edit,
    output: Schema.Struct({ ...EditTerms.fields, reviewed: Schema.String }),
    who,
    reads: true,
    waits: true,
  }),
  submit_edit: operation({
    says: "Send a reviewed proposal with a timed hold, or record direct agreement. A tax quote can shorten the hold.",
    input: {
      ...edit,
      reviewed: Schema.String,
      action: Schema.Union([
        confirm,
        Schema.Struct({
          kind: Schema.Literal("send"),
          minutes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10080 })),
        }),
      ]),
    },
    output: StaffProposal,
    who,
    thing: "order",
    waits: true,
  }),
  decide_edit: operation({
    says: "Withdraw a pending proposal or confirm it after speaking to the buyer.",
    input: {
      id: Schema.String,
      proposal: Schema.String,
      action: Schema.Union([confirm, Schema.Struct({ kind: Schema.Literal("withdraw") })]),
    },
    output: StaffProposal,
    who,
    thing: "order",
    waits: true,
  }),
};
