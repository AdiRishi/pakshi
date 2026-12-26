import { shopCurrency } from "@repo/definition";
import { Call, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

/** What the site says about its shop, in the release that asks. */
export const shopOfSite = Effect.gen(function* () {
  const { definition } = (yield* Call).release;
  const currency = shopCurrency(definition.payments);
  if (definition.shop && currency !== undefined)
    return { ...definition.shop, currency, tax: definition.payments?.tax ?? null };
  return yield* new Refusal({
    code: "invalid",
    message: "This site has no shop.",
    fix: 'Add shop: { deliverTo: ["GB"] } to defineSite in src/site.ts.',
  });
});
