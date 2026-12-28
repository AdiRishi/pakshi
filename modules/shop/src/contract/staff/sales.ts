import { WireMoney } from "@repo/definition/schema";
import { call, calls, Steps } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { Named, Time } from "./shared.ts";

/** What the shop has sold. */
export const SalesCalls = calls(
  /**
   * What an owner asks each week, about the orders that were paid in a time. Cancelled ones don't
   * count.
   */
  call("shop.sales", {
    input: { from: Time, until: Time, currency: Schema.optionalKey(Schema.String) },
    output: Schema.Struct({
      orders: Schema.Int,
      /** What the buyers paid, with the delivery. */
      total: WireMoney,
      delivery: WireMoney,
      /** What went back of it since. */
      refunded: WireMoney,
      /** What sold best, without what came back. At most 50. */
      things: Schema.Array(
        Schema.Struct({ variant: Schema.String, ...Named.fields, total: WireMoney }),
      ),
    }),
    staff: { can: "payments.read" },
    reads: true,
  }),
  /** The same orders for a chart: how many there were in each step, and what the buyers paid. */
  call("shop.sales_over_time", {
    input: { steps: Steps, until: Time, currency: Schema.optionalKey(Schema.String) },
    output: Schema.Array(Schema.Struct({ orders: Schema.Int, total: WireMoney })),
    staff: { can: "payments.read" },
    reads: true,
  }),
  /**
   * A file for Excel with the orders that were paid in a time, up to 10,000. More are refused with
   * `too_many`. Save `csv` as it is.
   */
  call("shop.export_orders", {
    input: { from: Time, until: Time },
    output: Schema.Struct({ name: Schema.String, csv: Schema.String }),
    staff: { can: "payments.read" },
    reads: true,
    log: "download",
  }),
);
