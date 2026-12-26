import { cloudflareDelivery, Delivery, siteDelivery, simulatedDelivery } from "@repo/email/runtime";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { Bound } from "./bindings.ts";

const notConnected = Layer.succeed(Delivery, {
  deliver: () =>
    Effect.die(new Error("This Runtime can't send emails yet. Deploy the site again.")),
});

/** Through the provider that the site brings, or else through Cloudflare. */
const byRelease = (EMAIL: Bound["EMAIL"]) =>
  Layer.effect(
    Delivery,
    Effect.gen(function* () {
      const site = yield* Effect.provide(Delivery, siteDelivery);
      const cloudflare = yield* Effect.provide(
        Delivery,
        EMAIL ? cloudflareDelivery(EMAIL) : notConnected,
      );
      return Delivery.of({
        deliver: Effect.fnUntraced(function* (email) {
          const { email: settings } = (yield* Call).release.definition;
          yield* (settings?.provider === "site" ? site : cloudflare).deliver(email);
        }),
      });
    }),
  );

export const delivery = ({ EMAIL, SIMULATED }: Bound) =>
  SIMULATED ? simulatedDelivery : byRelease(EMAIL);
