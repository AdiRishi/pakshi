import { type PaymentProvider, ProviderRefused } from "@repo/payments/provider";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { mipsApi } from "./api.ts";
import { checkouts, least } from "./checkout.ts";
import { readNotice } from "./notices.ts";
import { orders } from "./order.ts";
import { referenceOf } from "./reference.ts";
import type { MipsSettings } from "./settings.ts";

export function make(settings: MipsSettings): PaymentProvider {
  const api = mipsApi(settings);
  const currencies = Redacted.value(settings.MIPS_CURRENCIES)
    .toUpperCase()
    .split(/[\s,]+/u)
    .filter(Boolean);
  return {
    name: "mIPS",
    account: `${Redacted.value(settings.MIPS_MERCHANT_ID)}/${Redacted.value(settings.MIPS_ENTITY_ID)}`,
    currencies,
    least: () => least,
    renewals: { kind: "by_link" },
    refunds: false,
    ...checkouts(api, currencies),
    charge: () => new ProviderRefused({ message: "With mIPS the buyer makes every payment." }),
    lookCharge: () => Effect.succeed(null),
    forget: () => Effect.void,
    refund: () =>
      new ProviderRefused({ message: "Refund this payment in mIPS's back office, my.mips.mu." }),
    lookRefund: () => Effect.succeed(null),
    // mIPS tells nobody about refunds and disputes.
    takenBack: () => Effect.succeed([]),
    history: null,
    readNotice: ({ body }) => readNotice(api, settings, body),
    asksToReadNotices: true,
    thanks: "success",
    // mIPS looks for an order only for its own merchant, so an order that can't exist is enough.
    check: Effect.gen(function* () {
      const reference = referenceOf(crypto.randomUUID()) ?? "";
      yield* orders(api).find(reference, { minor: least, currency: currencies[0] ?? "MUR" });
    }),
  };
}
