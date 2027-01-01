import type { Place } from "@repo/addresses";
import { addressLines, readAnywhere } from "@repo/addresses/world";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Offered } from "../catalogue/product.ts";
import type { Postage } from "../contract/couriers.ts";
import type { Market } from "../contract/pricing.ts";
import type { NotOffered } from "../contract/staff/deliveries.ts";
import { findSender } from "../couriers/rows.ts";
import { priceFor, weigh } from "../rules/delivery-price.ts";
import { isSameTag } from "../rules/tags.ts";
import { reaches } from "../rules/zones.ts";
import { readLocations } from "../stock/locations.ts";
import { type RateRequest, requestFor } from "./postage.ts";
import {
  type DeliveryRow,
  inLanguage,
  listDeliveries,
  listZones,
  serves,
  weightsOf,
} from "./rows.ts";

type Bought = Offered & { readonly quantity: number };
type Thing = Pick<Bought, "variant" | "title" | "tags" | "quantity"> & {
  /** Instead of the weight of the variant. */
  readonly grams?: number;
};

/** What is to be delivered. `worth` is what the things cost after a code. */
interface Sent {
  readonly things: readonly Thing[];
  readonly market: Market;
  readonly worth: number;
}

export function parcelTerms(
  way: DeliveryRow,
  things: readonly (Pick<Thing, "title" | "tags" | "quantity"> & {
    readonly grams: number | null;
  })[],
  worth: number,
) {
  const grams = weigh(things, way.grams_without);
  const tariff = { by: way.priced_by, steps: way.steps, freeFrom: way.free_from };
  const notTaken = things.filter(({ tags }) =>
    tags.some((tag) => way.not_for.some((one) => isSameTag(one, tag))),
  );
  return { price: priceFor(tariff, { grams, worth }), notTaken };
}

/**
 * Every way in which an order can get to somebody, the cheapest first, with its price, and why there are
 * no others.
 */
export const waysTo = Effect.fnUntraced(function* (
  to: Place,
  { things, worth, market }: Sent,
  language: string,
  postage: readonly Postage[],
) {
  const [first] = (yield* Call).release.definition.languages;
  const zones = new Map((yield* listZones).map((zone) => [zone.id, zone]));
  const methods = yield* listDeliveries(market);
  const sites = methods.some((way) => way.location) ? yield* readLocations : [];
  const locations = new Map(sites.map((site) => [site.id, site]));
  /** Why each of the others isn't there, for staff. */
  const others: { readonly id: string; readonly why: NotOffered }[] = [];
  const leaveOut = ({ id }: { readonly id: string }, why: NotOffered) => {
    others.push({ id, why });
  };
  const all = methods.flatMap((way) => {
    const location = way.location ? locations.get(way.location) : null;
    if (way.location && !serves(location, way.collects)) {
      leaveOut(way, "location");
      return [];
    }
    return [
      {
        way,
        location: location ?? null,
        reaches: way.collects
          ? "yes"
          : reaches({ goesTo: way.goes_to, notTo: way.not_to }, zones, to),
      },
    ];
  });
  const weightOf = yield* weightsOf(things.map(({ variant }) => variant));
  const weighed = things.map(({ variant, quantity, grams = weightOf(variant), title, tags }) => ({
    grams,
    quantity,
    title,
    tags,
  }));
  for (const { way, reaches: isThere } of all)
    if (isThere !== "yes") leaveOut(way, isThere === "no" ? "elsewhere" : "say_where");
  const here = all
    .filter((one) => one.reaches === "yes")
    .map(({ way, location }) => ({ way, location, ...parcelTerms(way, weighed, worth) }));
  const pending = new Map<string, RateRequest>();
  const shipping = here.some(
    ({ way, price, notTaken }) => way.carrier && price !== null && !notTaken.length,
  )
    ? yield* findSender
    : null;
  const needsAddress = shipping !== null && readAnywhere(to).wrong.length > 0;
  const ways = [];
  for (const { way, price, notTaken, location } of here) {
    if (notTaken.length) continue;
    if (price === null) {
      leaveOut(way, "too_much");
      continue;
    }
    const { id, collects, carrier } = way;
    let quote: Postage | null = null;
    let charge = price;
    if (carrier && shipping) {
      if (needsAddress) {
        leaveOut(way, "whole_address");
        continue;
      }
      const request = yield* requestFor(
        carrier,
        shipping,
        location,
        to,
        weigh(weighed, carrier.gramsWithout),
        market.currency,
      );
      if (!request) {
        leaveOut(way, "courier_setup");
        continue;
      }
      quote = postage.find((one) => one.request === request.request) ?? null;
      if (!quote) {
        pending.set(request.request, request);
        leaveOut(way, "no_quote");
        continue;
      }
      if (carrier.charge === "carrier" && (way.free_from === null || worth < way.free_from))
        charge = quote.price.$money[0];
    }
    const name = inLanguage(way.name, language, first);
    const details = inLanguage(way.help, language, first);
    const help =
      collects && location?.address
        ? [details, ...addressLines(location.address, language), location.instructions]
            .filter(Boolean)
            .join("\n")
        : details;
    ways.push({ id, name, help, collects, price: charge, location, postage: quote });
  }
  return {
    pending: [...pending.values()],
    others,
    ways: ways.toSorted((one, other) => one.price - other.price),
    /** The titles of what keeps an order from a way that goes there. */
    notTaken: [...new Set(here.flatMap((one) => one.notTaken.map(({ title }) => title)))],
    /** Whether one goes there, and only takes orders that are lighter or cheaper. */
    isTooMuch: here.some(({ way, price }) => price === null && !way.collects),
    /** Whether there may be more ways once the buyer has said their state and their postcode. */
    asksForPlace: needsAddress || all.some((one) => one.reaches === "unknown"),
    /** Whether any of them goes to a part of the country. */
    goesToCountry: all.some(
      ({ way }) =>
        !way.collects &&
        reaches({ goesTo: way.goes_to, notTo: [] }, zones, { ...to, region: "", postcode: "" }) !==
          "no",
    ),
  };
});
