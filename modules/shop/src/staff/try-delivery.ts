import { readAnywhere } from "@repo/addresses/world";
import { wireMoney } from "@repo/definition/wire";
import { Call, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { DeliveryInput } from "../contract/staff/deliveries.ts";
import { aboutCourier } from "../couriers/show.ts";
import { quotePostage } from "../delivery/postage.ts";
import { waysTo } from "../delivery/ways.ts";
import { marketById } from "../prices/markets.ts";
import { taxForPreview } from "../tax/at-checkout.ts";
import { minorOf } from "./amounts.ts";

/** Goes the way of a checkout, for staff who want to know what their settings do. */
export const tryDelivery = Effect.fn("shop.tryDelivery")(function* (
  input: DeliveryInput<"try_delivery">,
) {
  const market = yield* marketById(input.market);
  const [language] = (yield* Call).release.definition.languages;
  const { currency } = market;
  const worth = yield* minorOf(input.worth, currency);
  const { place: to, wrong } = readAnywhere(input.to);
  const mistyped = wrong.find(
    ({ part }) => part === "country" || (part === "postcode" && to[part]),
  );
  if (mistyped) return yield* staffRefusal("invalid", mistyped.says, { fields: [mistyped.part] });
  const { grams } = input;
  const thing = {
    variant: "",
    title: "",
    tags: [],
    quantity: 1,
    ...(grams !== null && { grams }),
  };
  const sent = { things: [thing], worth, market };
  const local = yield* waysTo(to, sent, language, []);
  const quotes = yield* Effect.forEach(local.pending, quotePostage, { concurrency: 3 });
  const postage = quotes.filter((one) => one !== null);
  const { ways, others } = postage.length ? yield* waysTo(to, sent, language, postage) : local;

  const preview = yield* taxForPreview(currency, input.calculator);
  const usual = { taxClass: null, code: null, quantity: 1 };
  const offered = [];
  const untaxed = [];
  for (const { id, price, collects, location, postage: quote } of ways) {
    const goods = { ...usual, id: "goods", isGoods: true, amount: worth, value: worth };
    const delivery = { ...usual, id: "delivery", isGoods: false, amount: price, value: price };
    const taxed = yield* preview([goods, delivery], collects ? (location?.address ?? null) : to);
    if ("why" in taxed) {
      untaxed.push({ id, why: taxed.why });
      continue;
    }
    offered.push({
      id,
      price: wireMoney(price, currency),
      postage: quote && {
        courier: (yield* aboutCourier(quote.courier)).title,
        service: quote.service,
        price: quote.price,
        days: quote.days,
      },
      tax: taxed.total === null ? null : wireMoney(taxed.total, currency),
      ...("taxReference" in taxed && { taxReference: taxed.taxReference }),
    });
  }
  return { offered, others: [...others, ...untaxed] };
});
