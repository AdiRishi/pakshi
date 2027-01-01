import { type PaymentProvider, ProviderRefused } from "@repo/payments/provider";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { mipsApi } from "./api.ts";
import { checkouts, least } from "./checkout.ts";
import { readNotice } from "./notices.ts";
import { OrderCurrency, orders } from "./order.ts";
import { referenceOf } from "./reference.ts";
import { type MipsSettings, settings } from "./settings.ts";

const renewals: PaymentProvider["renewals"] = { kind: "by_link" };

/** What is known without the owner's keys. */
export const about = {
  settings,
  /** Pakshi has no way to give it the address for notices. */
  wantsAddress: true,
  renewals: renewals.kind,
  least: () => least,
  refunds: false,
};

/**
 * Nobody has tried this with a real account. mIPS shows its documentation only to merchants, so the
 * code follows the sources that `api.ts` names.
 */
export function make(keys: MipsSettings): PaymentProvider {
  const api = mipsApi(keys);
  const currencies = Redacted.value(keys.MIPS_CURRENCIES)
    .toUpperCase()
    .split(/[\s,]+/u)
    .filter(Schema.is(OrderCurrency));
  const takes = (currency: string) => currencies.includes(currency);
  return {
    name: "mIPS",
    account: `${Redacted.value(keys.MIPS_MERCHANT_ID)}/${Redacted.value(keys.MIPS_ENTITY_ID)}`,
    least: about.least,
    takes,
    renewals,
    refunds: about.refunds,
    ...checkouts(api, takes),
    charge: () => new ProviderRefused({ message: "With mIPS the buyer makes every payment." }),
    lookCharge: () => Effect.succeed(null),
    forget: () => Effect.void,
    refund: () =>
      new ProviderRefused({ message: "Refund this payment in mIPS's back office, my.mips.mu." }),
    lookRefund: () => Effect.succeed(null),
    // The merchant has to reconcile refunds and disputes in the back office.
    takenBack: () => Effect.succeed([]),
    history: null,
    payouts: null,
    readNotice: ({ body }) => readNotice(api, keys, body),
    asksToReadNotices: true,
    thanks: "success",
    // mIPS looks for an order only for its own merchant, so an order that can't exist is enough.
    check: Effect.gen(function* () {
      const [currency] = currencies;
      if (!currency)
        return yield* new ProviderRefused({
          message: "Set MIPS_CURRENCIES to approved two-decimal currency codes such as MUR.",
        });
      const reference = referenceOf(crypto.randomUUID()) ?? "";
      yield* orders(api).find(reference, { minorUnits: least, currency });
    }),
  };
}
