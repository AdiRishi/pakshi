import { DiscountInput } from "@repo/commerce-contract";
import { Schedule, type JobEvent } from "@repo/jobs";
import * as Schema from "effect/Schema";

import type { PaidCheckout } from "./types.ts";

const name = Schema.NonEmptyString.check(Schema.isTrimmed());

export const CheckoutPaid = Schema.Struct({
  checkout: Schema.Struct({
    id: name,
    offer: name,
    recipientId: Schema.NullOr(name),
    resources: Schema.Array(name),
  }) satisfies Schema.Codec<PaidCheckout>,
});

export function checkoutPaid({ id, offer, recipientId, resources }: PaidCheckout): JobEvent {
  return {
    handler: "checkout.paid",
    version: 1,
    key: id,
    payload: { checkout: { id, offer, recipientId, resources: [...resources] } },
  };
}

const Callback = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("checkout.paid"), version: Schema.Literal(1) }),
  Schema.Struct({
    kind: Schema.Literal("schedule"),
    version: Schema.Literal(1),
    name: Schedule.fields.name,
    cron: Schedule.fields.cron,
    timezone: Schedule.fields.timezone,
  }),
  Schema.Struct({ kind: Schema.Literal("discount"), variantId: DiscountInput.fields.variantId }),
]);

export const Callbacks = Schema.Array(Callback).check(
  Schema.makeFilter((callbacks) => {
    const keys = new Set<string>();
    for (const callback of callbacks) {
      const key =
        callback.kind === "discount"
          ? "discount:" + callback.variantId
          : callback.kind === "schedule"
            ? "schedule:" + callback.name
            : callback.kind;
      if (keys.has(key)) return `Duplicate callback "${key}".`;
      keys.add(key);
    }
  }),
);
export type Callbacks = typeof Callbacks.Type;
