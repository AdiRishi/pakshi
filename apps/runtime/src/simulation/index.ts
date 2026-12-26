import { simulatedDelivery } from "@repo/email/runtime";
import { pretendPrinter } from "@repo/invoices/runtime";
import { pretendReceivers } from "@repo/kernel";
import { Providers } from "@repo/payments";
import { inDatabase, pretendBank, pretendProvider } from "@repo/payments/pretend";
import { pretendCouriers } from "@repo/shop/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { about } from "../providers.ts";
import { atSimulatedTime } from "./clock.ts";
import { simulation } from "./module.ts";

/** Pretends to be every company, on a developer's computer and in tests. */
const pretendProviders = Layer.effect(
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

export const tools = {
  atSimulatedTime,
  pretendCouriers,
  pretendPrinter,
  pretendProviders,
  pretendReceivers,
  simulatedDelivery,
  simulation,
};
