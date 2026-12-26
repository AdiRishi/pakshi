import type { Amount } from "@repo/payments/provider";
import { ProviderUnclear } from "@repo/payments/provider";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { MipsApi } from "./api.ts";

export const Order = Schema.Struct({
  id_order: Schema.String,
  order_status: Schema.String,
  amount: Schema.Finite,
  currency: Schema.String,
  order_link: Schema.optionalKey(Schema.NullOr(Schema.String)),
  last_transaction_date: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
const Orders = Schema.Struct({ orders: Schema.optionalKey(Schema.Array(Order)) });

/** mIPS writes amounts with a point, such as 19.99. All its currencies have two decimals. */
export const orderFor = (reference: string, { minorUnits, currency }: Amount) => ({
  id_order: reference,
  currency,
  amount: minorUnits / 100,
});

/** The documents disagree on whether mIPS answers 19.99 or 1999, so both are the 1999 that was asked. */
export const amountIn = ({ amount, currency }: typeof Order.Type, asked: Amount): Amount => ({
  minorUnits: amount === asked.minorUnits ? amount : Math.round(amount * 100),
  currency,
});

const unclear = (message: string) => new ProviderUnclear({ message, keyRefused: false });

export function orders(api: MipsApi) {
  const manage = (instruction: string, reference: string, amount: Amount) =>
    api("orders_management", { instruction, order: orderFor(reference, amount) }, Orders);

  return {
    /** `null` if mIPS has no such order. */
    find: Effect.fnUntraced(function* (reference: string, amount: Amount) {
      const { orders: found = [] } = yield* manage("get_order_all_data", reference, amount).pipe(
        Effect.catchTag("MipsDeclined", ({ message }) =>
          /not found|no order|not exist|unknown order/iu.test(message)
            ? Effect.succeed({ orders: [] })
            : Effect.fail(unclear(message)),
        ),
      );
      return found.find((one) => one.id_order === reference) ?? null;
    }),
    /** Does nothing if mIPS refuses, for example because somebody has paid. */
    cancel: (reference: string, amount: Amount) =>
      manage("cancel_order", reference, amount).pipe(
        Effect.catchTag("MipsDeclined", () => Effect.void),
        Effect.asVoid,
      ),
  };
}
