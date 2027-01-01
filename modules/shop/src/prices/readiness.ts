import { placeInWords } from "@repo/addresses/world";
import { percentOf } from "@repo/definition/numbers";
import { Call, Database, rowsOf, staffReader } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { cashSettings } from "../checkout/cash.ts";
import { hasKeys } from "../checkout/quote.ts";
import type { Market, Readiness } from "../contract/pricing.ts";
import { type DeliveryRow, listDeliveries, listZones, serves } from "../delivery/rows.ts";
import { placeKey, placeOfKey, type TaxPlace } from "../rules/tax-area.ts";
import { taxIn } from "../rules/tax.ts";
import { reaches, type Zone } from "../rules/zones.ts";
import { readLocations } from "../stock/locations.ts";
import { taxNow } from "../tax/at-checkout.ts";
import { providerCountries } from "../tax/providers.ts";
import { providerStatus } from "../tax/through-site.ts";
import { allMarkets } from "./markets.ts";

type Reach = Readiness["countries"][number];

const readCounts = rowsOf(Schema.Struct({ published: Schema.Int, priced: Schema.Int }));
const readKinds = rowsOf(Schema.Struct({ kind: Schema.NullOr(Schema.String) }));

/** How far the ways of delivery go in a country, before a buyer has said where they live. */
function deliveryTo(
  country: string,
  ways: readonly DeliveryRow[],
  zones: ReadonlyMap<string, Zone>,
): Reach["delivery"] {
  const reached = ways.flatMap((way) =>
    way.collects
      ? []
      : reaches({ goesTo: way.goes_to, notTo: way.not_to }, zones, {
          country,
          region: "",
          postcode: "",
        }),
  );
  if (reached.includes("yes")) return "all";
  if (reached.includes("unknown")) return "part";
  return ways.some(({ collects }) => collects) ? "collect" : "none";
}

/**
 * The tax in a price as the checkout works it out, or `null` if it can't for some kind of goods. A region
 * with a registration of its own counts beside its country.
 */
const taxesForMarket = Effect.fnUntraced(function* (
  currency: string,
  kinds: readonly (string | null)[],
  providers: Effect.Success<typeof connections>,
) {
  const { local, collects } = yield* taxNow(currency);
  const reader = yield* staffReader;
  const lines = [null, ...kinds.filter((kind) => kind !== null)].map((kind) => ({
    isGoods: true,
    kind,
    quantity: 1,
    amount: 1,
    value: 1,
  }));
  const taxAt = (place: TaxPlace): Pick<Reach, "tax" | "provider"> => {
    const order = local(lines, place);
    const provider = providers.get(place.country);
    if (provider && order.row) {
      const { id, title, ready } = provider;
      const { goodsUpTo } = order.row;
      const available = ready && (!goodsUpTo || goodsUpTo.$money[1] === currency);
      return { provider: { id, title }, tax: available ? [] : null };
    }
    const found = taxIn(order);
    if (!found) return { tax: null };
    const [usual] = found.lines;
    return {
      tax: (usual?.taxes ?? []).map(({ name, ppm }) => ({ name, percent: percentOf(ppm) })),
    };
  };
  return (country: string) => ({
    ...taxAt({ country, region: "" }),
    regions: collects.flatMap(({ place: key, ratesOf }) => {
      const place = placeOfKey(key);
      if (place.country !== country || !place.region) return [];
      return [{ place: placeKey(ratesOf), name: placeInWords(place, reader), ...taxAt(place) }];
    }),
  });
});

const connections = Effect.gen(function* () {
  const selected = (yield* providerCountries).flatMap(({ country, provider, registered }) =>
    registered && provider ? [{ country, id: provider }] : [],
  );
  const installed = (yield* Call).release.definition.shop?.taxProviders ?? {};
  const ids = new Set(selected.map(({ id }) => id));
  const checked = yield* Effect.forEach(
    Object.entries(installed).filter(([id]) => ids.has(id)),
    providerStatus,
    { concurrency: 3 },
  );
  return new Map(
    selected.map(({ country, id }) => {
      const status = checked.find((one) => one.id === id);
      const ready = status?.state === "ready" || status?.state === "test";
      return [country, { id, title: status?.title ?? id, ready }];
    }),
  );
});

const readinessOf = Effect.fnUntraced(function* (
  market: Market & { readonly isOpen: boolean },
  providers: Effect.Success<typeof connections>,
) {
  const { sql } = yield* Database;
  const { id, currency } = market;
  const { currencies = {} } = (yield* Call).release.definition.payments ?? {};
  const [counts = { published: 0, priced: 0 }] =
    yield* readCounts(sql`SELECT count(*) AS published, count(p.price) AS priced
      FROM shop_variants v LEFT JOIN shop_prices p
        ON p.variant = v.id AND p.market = ${id} AND p.currency = ${currency}
      WHERE v.on_sale = 1`);
  const kinds = yield* readKinds(sql`SELECT DISTINCT v.tax_class AS kind FROM shop_variants v
    JOIN shop_prices p ON p.variant = v.id AND p.market = ${id} AND p.currency = ${currency}
    WHERE v.on_sale = 1 AND p.price IS NOT NULL`);
  const taxOf = yield* taxesForMarket(
    currency,
    kinds.map(({ kind }) => kind),
    providers,
  );
  const zones = new Map((yield* listZones).map((zone) => [zone.id, zone]));
  const places = new Map((yield* readLocations).map((place) => [place.id, place]));
  const ways = (yield* listDeliveries(market)).filter(
    ({ location, collects }) => !location || serves(places.get(location), collects),
  );
  const countries = market.countries.map((country): Reach => {
    const delivery = deliveryTo(country, ways, zones);
    const applied = taxOf(country);
    const { tax, regions } = applied;
    const isTaxed = tax !== null || regions.some((region) => region.tax !== null);
    return { country, delivery, ...applied, isServed: delivery !== "none" && isTaxed };
  });
  const online = !Object.hasOwn(currencies, currency)
    ? "no_provider"
    : (yield* hasKeys(currency))
      ? "works"
      : "no_keys";
  const { is_on: isOn, deliveries } = yield* cashSettings(currency);
  const cash =
    isOn && ways.some((way) => !way.collects && (!deliveries || deliveries.includes(way.id)));
  const served = countries.filter(({ isServed }) => isServed);
  const canSell =
    market.isOpen && counts.priced > 0 && served.length > 0 && (online === "works" || cash);
  const isEverywhere = countries.every(
    ({ isServed, tax, regions }) =>
      isServed && tax !== null && regions.every((region) => region.tax !== null),
  );
  const state = !canSell ? "not_selling" : isEverywhere ? "selling" : "partly";
  return { ...market, ...counts, countries, online, cash, state } satisfies Readiness;
});

/** Asks the same rules as the checkout, so that a market that sells here also sells there. */
export const readiness = Effect.gen(function* () {
  const providers = yield* connections;
  return yield* Effect.forEach(yield* allMarkets, (market) => readinessOf(market, providers));
});
