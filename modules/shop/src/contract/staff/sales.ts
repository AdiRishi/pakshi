import { WireMoney } from "@repo/definition/schema";
import { contract, operation, Steps, type InputOf } from "@repo/module/contract";
import { payoutStates } from "@repo/payments/contract/staff";
import * as Schema from "effect/Schema";

import { Named, Time } from "./shared.ts";

const who = { business: true, staff: { can: "payments.read" } } as const;
const filters = {
  until: Time,
  currency: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u))),
  customer: Schema.optionalKey(Schema.NonEmptyString),
  order: Schema.optionalKey(Schema.NonEmptyString),
};
const range = { from: Time, ...filters };
const interval = { steps: Steps, ...filters };
const amounts = {
  total: WireMoney,
  refunded: WireMoney,
  pending: WireMoney,
  disputed: WireMoney,
  retained: WireMoney,
  invoiced: WireMoney,
  credited: WireMoney,
  tax: WireMoney,
  goodwill: WireMoney,
};
const period = { orders: Schema.Int, ...amounts };
const file = Schema.Struct({ name: Schema.String, csv: Schema.String });

export const salesReports = contract("shop", {
  operations: {
    sales: operation({
      says: "Confirmed order payments and refunds in one currency, with issued tax documents and separate bank settlement. Times are milliseconds, until is exclusive.",
      input: range,
      output: Schema.Struct({
        ...period,
        delivery: WireMoney,
        things: Schema.Array(
          Schema.Struct({ variant: Schema.String, ...Named.fields, total: WireMoney }),
        ),
        recent: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            number: Schema.String,
            customer: Schema.NullOr(Schema.String),
            name: Schema.NullOr(Schema.String),
            credits: Schema.Array(Schema.String),
            ...amounts,
          }),
        ),
        payouts: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            reference: Schema.String,
            state: Schema.Literals(payoutStates),
            at: Time,
            received: WireMoney,
            fees: WireMoney,
          }),
        ),
      }),
      who,
      reads: true,
    }),
    sales_over_time: operation({
      says: "One result per interval starting at each step. Count each paid order once per interval, including when several receipts arrived.",
      input: interval,
      output: Schema.Array(Schema.Struct(period)),
      who,
      reads: true,
    }),
    export_orders: operation({
      says: "Download up to 10,000 orders with activity during this period. Contact details require access to buyers.",
      input: range,
      output: file,
      who,
      reads: true,
      log: "download",
    }),
    export_sales: operation({
      says: "Download sales and tax by interval, without customer details or bank settlements.",
      input: interval,
      output: file,
      who,
      reads: true,
      log: "download",
    }),
  },
});
export type SalesInput<Name extends keyof typeof salesReports.operations> = InputOf<
  typeof salesReports,
  Name
>;
