import { Providers } from "@repo/payments";
import { inDatabase, pretendBank, pretendProvider } from "@repo/payments/pretend";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { about } from "../providers.ts";

export { simulatedDelivery } from "@repo/email/runtime";
export { pretendPrinter } from "@repo/invoices/runtime";
export { pretendReceivers } from "@repo/kernel";
export { pretendCouriers } from "@repo/shop/runtime";
export { atSimulatedTime } from "./clock.ts";
export { simulation } from "./module.ts";

/** Pretends to be every company, on a developer's computer and in tests. */
export const pretendProviders = Layer.effect(
  Providers,
  Effect.map(inDatabase, (store) => {
    const bank = pretendBank(store);
    return Providers.of({
      about,
      missing: () => Effect.succeed([]),
      get: Effect.fnUntraced(function* (name) {
        const { title = name, renewals = "by_link", refunds = false } = (yield* about(name)) ?? {};
        return {
          ...pretendProvider({ bank, byLink: renewals === "by_link" }),
          name: title,
          refunds,
        };
      }),
    });
  }),
);
