import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Offered } from "../catalogue/product.ts";
import { priceFor, weigh } from "../rules/delivery-price.ts";
import { isSameTag } from "../rules/tags.ts";
import { type Destination, reaches } from "../rules/zones.ts";
import { shopOfSite } from "../site.ts";
import { inLanguage, listDeliveries, listZones, weightsOf } from "./rows.ts";

type Bought = Offered & { readonly quantity: number };

/** What is to be delivered. `worth` is what the things cost after a code. */
interface Sent {
  readonly things: readonly Pick<Bought, "variant" | "title" | "tags" | "quantity">[];
  readonly worth: number;
}

/**
 * Every way in which an order can get to somebody, the cheapest first, with its price, and why there are
 * no others.
 */
export const waysTo = Effect.fnUntraced(function* (
  to: Destination,
  { things, worth }: Sent,
  language: string,
) {
  const { currency } = yield* shopOfSite;
  const [first] = (yield* Call).release.definition.languages;
  const zones = new Map((yield* listZones).map((zone) => [zone.id, zone]));
  const all = (yield* listDeliveries(currency)).map((way) => ({
    way,
    reaches: way.collects ? "yes" : reaches({ goesTo: way.goes_to, notTo: way.not_to }, zones, to),
  }));
  const weightOf = yield* weightsOf(things.map(({ variant }) => variant));
  const weighed = things.map(({ variant, quantity }) => ({ grams: weightOf(variant), quantity }));
  const here = all
    .filter((one) => one.reaches === "yes")
    .map(({ way }) => {
      const grams = weigh(weighed, way.grams_without);
      const tariff = { by: way.priced_by, steps: way.steps, freeFrom: way.free_from };
      const notTaken = things.filter(({ tags }) =>
        tags.some((tag) => way.not_for.some((one) => isSameTag(one, tag))),
      );
      return { way, price: priceFor(tariff, { grams, worth }), notTaken };
    });
  return {
    ways: here
      .flatMap(({ way, price, notTaken }) => {
        if (price === null || notTaken.length) return [];
        const { id, collects } = way;
        const name = inLanguage(way.name, language, first);
        return [{ id, name, help: inLanguage(way.help, language, first), collects, price }];
      })
      .toSorted((one, other) => one.price - other.price),
    /** The titles of what keeps an order from a way that goes there. */
    notTaken: [...new Set(here.flatMap((one) => one.notTaken.map(({ title }) => title)))],
    /** Whether one goes there, and only takes orders that are lighter or cheaper. */
    isTooMuch: here.some(({ way, price }) => price === null && !way.collects),
    /** Whether there may be more ways once the buyer has said their state and their postcode. */
    asksForPlace: all.some((one) => one.reaches === "unknown"),
    /** Whether any of them goes to a part of the country. */
    goesToCountry: all.some(
      ({ way }) =>
        !way.collects &&
        reaches({ goesTo: way.goes_to, notTo: [] }, zones, { ...to, region: "", postcode: "" }) !==
          "no",
    ),
  };
});
