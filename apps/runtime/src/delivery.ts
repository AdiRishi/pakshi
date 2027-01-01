import { cloudflareDelivery, Delivery, siteDelivery } from "@repo/email/runtime";
import { Call, type SiteStorage } from "@repo/module/runtime";
import { recordRequest } from "@repo/module/usage";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { type Bound, isStandalone } from "./bindings.ts";
import { recordOrLog } from "./failures.ts";

const notConnected = Layer.succeed(Delivery, {
  state: Effect.succeed("missing" as const),
  sender: Effect.succeed,
  deliver: () =>
    Effect.die(new Error("This Runtime can't send emails yet. Deploy the site again.")),
});

/** Through the provider that the site brings, or else through Cloudflare. */
export const delivery = (bound: Bound, sql: SiteStorage["sql"]) =>
  Layer.effect(
    Delivery,
    Effect.gen(function* () {
      const { EMAIL } = bound;
      const standalone = isStandalone(bound);
      const observe = (meter: "email.attempted" | "email.accepted", at: number) =>
        recordOrLog("Couldn't record email usage", () => recordRequest(meter, sql, at));
      const site = yield* Effect.provide(Delivery, siteDelivery);
      const cloudflare = yield* Effect.provide(
        Delivery,
        EMAIL ? cloudflareDelivery(EMAIL, bound.DEPLOYERS && EMAIL.sender) : notConnected,
      );
      const chosen = Effect.map(Call, ({ release }) =>
        release.definition.email?.provider === "site" ? site : cloudflare,
      );
      return Delivery.of({
        state: Effect.flatMap(chosen, ({ state }) => state),
        sender: (address) => Effect.flatMap(chosen, ({ sender }) => sender(address)),
        deliver: Effect.fnUntraced(function* (email, isSecret) {
          const provider = yield* chosen;
          if (!standalone) return yield* provider.deliver(email, isSecret);
          const at = yield* Clock.currentTimeMillis;
          observe("email.attempted", at);
          const result = yield* provider.deliver(email, isSecret);
          observe("email.accepted", at);
          return result;
        }),
      });
    }),
  );
