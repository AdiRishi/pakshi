import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { type Destination, reaches } from "../rules/zones.ts";
import { shopOfSite } from "../site.ts";
import { inLanguage, listDeliveries, listZones } from "./rows.ts";

/** Every way in which an order can get to somebody, the cheapest first, and why there are no others. */
export const waysTo = Effect.fnUntraced(function* (to: Destination, language: string) {
  const { currency } = yield* shopOfSite;
  const [first] = (yield* Call).release.definition.languages;
  const zones = new Map((yield* listZones).map((zone) => [zone.id, zone]));
  const all = (yield* listDeliveries(currency)).map((way) => ({
    way,
    reaches: way.collects ? "yes" : reaches({ goesTo: way.goes_to, notTo: way.not_to }, zones, to),
  }));
  return {
    ways: all
      .filter((one) => one.reaches === "yes")
      .map(({ way }) => ({
        id: way.id,
        name: inLanguage(way.name, language, first),
        help: inLanguage(way.help, language, first),
        collects: way.collects,
        price: way.price,
        freeFrom: way.free_from,
      })),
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
