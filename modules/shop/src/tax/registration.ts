import { invoices } from "@repo/invoices/contract";
import { ask } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { placeKey, placeOfKey, taxPlaceOf } from "../rules/tax-area.ts";

/**
 * The business that sells, with the places whose tax it collects. `null` until staff have written it
 * down. One in Monaco collects the tax of France.
 */
export const registrationNow = Effect.map(
  ask(invoices, "collects", { issuer: null }),
  (found) =>
    found && {
      ...found,
      place: taxPlaceOf(found.seller.place),
      collects: found.collects.map(({ place, ratesOf, ...limits }) => ({
        ...limits,
        place: placeKey(taxPlaceOf(placeOfKey(place))),
        ratesOf: taxPlaceOf(ratesOf),
      })),
    },
);
