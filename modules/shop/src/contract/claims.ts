import { WireMoney } from "@repo/definition/schema";
import { operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { Options } from "./index.ts";
import { RefundParts } from "./returns.ts";

const id = Schema.NonEmptyString;
const text = Schema.NullOr(Schema.String);
const inspection = { id, inspection: id };
const selection = {
  ...inspection,
  items: Schema.Array(Schema.Struct({ line: id, variant: id })).check(Schema.isMinLength(1)),
};
const who = { business: true, staff: { can: "orders.edit" } } as const;
const saved = Schema.Struct({ id });
const claim = { id, order: id, at: Schema.Int, by: text };
export const Reason = Schema.Literals(["address", "damaged", "refused", "lost"]);
const Claim = Schema.Union([
  Schema.Struct({
    ...claim,
    kind: Schema.Literal("replacement"),
    parcel: Schema.Int,
    reason: Reason,
  }),
  Schema.Struct({
    ...claim,
    kind: Schema.Literal("exchange"),
    inspection: id,
    replacement: id,
    difference: Schema.NullOr(WireMoney),
  }),
]);

export const claimOperations = {
  claims: operation({
    says: "Read the decisions on this order and any exchange that created it.",
    input: { id },
    output: Schema.Array(Claim),
    who: { business: true, staff: { can: "orders.read" } },
    reads: true,
  }),
  replace: operation({
    says: "Confirm the street and reserve a replacement for a lost or inspected carrier return. Handover is separate.",
    input: {
      id,
      revision: Schema.Int,
      once: id,
      parcel: Schema.Int,
      reason: Reason,
      street: id.check(Schema.isTrimmed(), Schema.isMaxLength(200)),
    },
    output: saved,
    who,
    thing: "order",
    recorded: "once",
  }),
  exchange_choices: operation({
    says: "List replacement variants in this buyer's market for each inspected line.",
    input: inspection,
    output: Schema.Array(
      Schema.Struct({
        line: id,
        quantity: Schema.Int,
        variants: Schema.Array(
          Schema.Struct({
            variant: id,
            title: Schema.String,
            options: Options,
            sku: text,
            price: WireMoney,
          }),
        ),
      }),
    ),
    who,
    reads: true,
  }),
  review_exchange: operation({
    says: "Review the whole inspection. A positive difference is due from the buyer, a negative one goes back to the original payments.",
    input: selection,
    output: Schema.Struct({
      seen: id,
      returned: WireMoney,
      replacement: WireMoney,
      difference: WireMoney,
      parts: RefundParts,
    }),
    who,
    waits: true,
    reads: true,
  }),
  exchange: operation({
    says: "Reserve the reviewed replacements and settle only the difference. Returns the linked order ID.",
    input: { ...selection, seen: id, once: id },
    output: saved,
    who,
    waits: true,
    thing: "order",
    recorded: "once",
  }),
};
