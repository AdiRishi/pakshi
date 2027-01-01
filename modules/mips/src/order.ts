import { decimalsOf } from "@repo/definition/values";
import { type Amount, Currency, ProviderUnclear } from "@repo/payments/provider";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { MipsApi } from "./api.ts";

const currencies = new Set(Intl.supportedValuesOf("currency"));
export const OrderCurrency = Currency.check(
  Schema.makeFilter((code) => currencies.has(code) && decimalsOf(code) === 2),
);

export const Order = Schema.Struct({
  id_order: Schema.String,
  order_status: Schema.String,
  amount: Schema.Finite.check(
    Schema.makeFilter((value) => {
      const cents = Math.round(value * 100);
      return cents >= 0 && Number.isSafeInteger(cents) && cents / 100 === value;
    }),
  ),
  currency: OrderCurrency,
  order_link: Schema.optionalKey(Schema.NullOr(Schema.String)),
  last_transaction_date: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
const Orders = Schema.Struct({ orders: Schema.Array(Order) });

/** The web order uses major units. Confirm the same scale on orders_management before launch. */
export const orderFor = (reference: string, { minorUnits, currency }: Amount) => ({
  id_order: reference,
  currency,
  amount: minorUnits / 100,
});

export const amountIn = ({ amount, currency }: typeof Order.Type): Amount => ({
  minorUnits: Math.round(amount * 100),
  currency,
});

const unclear = (message: string) => new ProviderUnclear({ message, keyRefused: false });

export function orders(api: MipsApi) {
  const manage = (instruction: string, reference: string, amount: Amount) =>
    api("orders_management", { instruction, order: orderFor(reference, amount) }, Orders);

  return {
    /** `null` if mIPS has no such order. */
    find: Effect.fnUntraced(function* (reference: string, amount: Amount) {
      const { orders: found } = yield* manage("get_order_all_data", reference, amount).pipe(
        Effect.catchTag("MipsDeclined", ({ message, missingOrder }) =>
          missingOrder ? Effect.succeed({ orders: [] }) : Effect.fail(unclear(message)),
        ),
      );
      if (found.length === 0) return null;
      const [order] = found;
      if (found.length !== 1 || order?.id_order !== reference)
        return yield* unclear("mIPS did not identify this order.");
      return order;
    }),
    /** Does nothing if mIPS refuses, for example because somebody has paid. */
    cancel: (reference: string, amount: Amount) =>
      manage("cancel_order", reference, amount).pipe(
        Effect.catchTag("MipsDeclined", () => Effect.void),
        Effect.asVoid,
      ),
  };
}
