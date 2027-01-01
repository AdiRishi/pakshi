import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { allMarkets } from "../prices/markets.ts";
import { placeOfKey, taxPlaceOf } from "../rules/tax-area.ts";
import { rowFor } from "../rules/tax.ts";
import { readLocations } from "../stock/locations.ts";
import { registrationNow } from "./registration.ts";

const read = rowsOf(Schema.Struct({ country: Schema.String, provider: Schema.String }));

export const selectedProviders = Effect.gen(function* () {
  const { sql } = yield* Database;
  const rows = yield* read(sql`SELECT country, provider FROM shop_tax_providers`);
  return new Map(rows.map(({ country, provider }) => [country, provider]));
});

/** A destination can use another country's rates. Keep its choice even after deregistration. */
export const providerCountries = Effect.gen(function* () {
  const from = yield* registrationNow;
  const selected = yield* selectedProviders;
  const registered = new Set(from?.collects.map(({ place }) => placeOfKey(place).country));
  if (from) {
    const destinations = (yield* allMarkets).flatMap(({ countries }) => countries);
    destinations.push(from.seller.place.country);
    for (const { pickup, address } of yield* readLocations)
      if (pickup && address) destinations.push(address.country);
    for (const country of destinations)
      if (rowFor(from, taxPlaceOf({ country, region: "" }))) registered.add(country);
  }
  return [...new Set([...registered, ...selected.keys()])].sort().map((country) => ({
    country,
    provider: selected.get(country) ?? null,
    registered: registered.has(country),
  }));
});
