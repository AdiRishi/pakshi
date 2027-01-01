import { placeForm, placeInWords } from "@repo/addresses/world";
import { million, percentOf, ppmIn } from "@repo/definition/numbers";
import { readerOf, write } from "@repo/definition/texts";
import { dayOf, isDay } from "@repo/definition/time";
import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import {
  Call,
  checkPerson,
  Database,
  type ReadThing,
  rowsOf,
  staffReader,
  staffRefusal,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { ShownRate, taxes } from "../contract/taxes.ts";
import { calculationOf } from "../orders/revisions.ts";
import { markets } from "../prices/markets.ts";
import { placeKey, placeOfKey, taxPlaceOf } from "../rules/tax-area.ts";
import type { Rate, TaxPart } from "../rules/tax-rules.ts";
import { deliveryKind, rowFor } from "../rules/tax.ts";
import { checkUnused, kindNamed, titleOf } from "../tax/kinds.ts";
import { always, knownKinds, knownOf } from "../tax/known.ts";
import { providerCountries } from "../tax/providers.ts";
import {
  type FoundRate,
  knownIn,
  type OwnRate,
  ownIn,
  readOwnRates,
  writeCheaper,
  writeParts,
} from "../tax/rates.ts";
import { recordingsFor } from "../tax/recording.ts";
import { registrationNow } from "../tax/registration.ts";
import { missingKeys, providerStatus } from "../tax/through-site.ts";
import { forStaff } from "../texts/staff/index.ts";
import { orderNamed } from "./refuse.ts";
import { idIn } from "./thing.ts";

type Input<Name extends keyof (typeof taxes)["operations"]> = InputOf<typeof taxes, Name>;
type Place = Pick<Input<"save_rate">, "country" | "region">;

export const showProviders = Effect.gen(function* () {
  const installed = (yield* Call).release.definition.shop?.taxProviders ?? {};
  return {
    countries: yield* providerCountries,
    providers: yield* Effect.forEach(Object.entries(installed), providerStatus, { concurrency: 3 }),
  };
});

export const setProvider = Effect.fn("taxes.setProvider")(function* ({
  country,
  provider,
  expected,
}: Input<"set_provider">) {
  const current = (yield* providerCountries).find((one) => one.country === country);
  if (!current || (!current.registered && provider !== null))
    return yield* staffRefusal("invalid", forStaff.said("tax.place"), { fields: ["country"] });
  if (current.provider !== expected)
    return yield* staffRefusal("condition", forStaff.said("tax.changed"));
  const { sql } = yield* Database;
  if (provider === null) {
    yield* sql`DELETE FROM shop_tax_providers WHERE country = ${country}`;
    return;
  }
  const installed = (yield* Call).release.definition.shop?.taxProviders ?? {};
  if (!Object.hasOwn(installed, provider))
    return yield* staffRefusal("invalid", forStaff.said("tax.provider"), { fields: ["provider"] });
  yield* sql`INSERT INTO shop_tax_providers (country, provider) VALUES (${country}, ${provider})
    ON CONFLICT (country) DO UPDATE SET provider = excluded.provider`;
});

export const orderTax = Effect.fn("taxes.ofOrder")(function* ({
  order,
  calculation,
}: Input<"of_order">) {
  yield* checkPerson("payments.read");
  const found = yield* orderNamed(order);
  const sale = yield* calculationOf(found, calculation);
  if (!sale?.tax_terms || !sale.quote_id)
    return yield* staffRefusal("not_found", forStaff.said("order.none"));
  const { issuer_id: issuer, tax_terms: terms, currency, lines } = sale;
  return {
    calculation: calculation ?? sale.quote_id,
    recordings: yield* recordingsFor(found.id, calculation ?? sale.quote_id),
    payBy: found.pay_by,
    cashUnit: found.pay_by === "cash" ? found.cash_unit : null,
    issuer,
    ...terms,
    currency,
    lines: lines.map((line) => ({
      line: line.id,
      kind: line.kind,
      title: line.title,
      taxClass: line.tax_class,
      code: line.hs_code,
      source: line.tax_rate,
      variant: line.variant,
      quantity: line.quantity,
      price: line.price,
      amount: line.amount,
      exchangeValue: line.exchange_value,
      value: line.value,
      discount: line.discount,
      taxes: line.taxes,
      noTax: line.no_tax,
    })),
  };
});

const shownParts = (parts: readonly TaxPart[]) =>
  parts.map(({ name, ppm }) => ({ name, percent: percentOf(ppm) }));
const shown = (
  { parts, cheaper }: Rate,
  { id, from }: Pick<ShownRate, "id" | "from">,
): ShownRate => ({
  id,
  from,
  parts: shownParts(parts),
  cheaper: cheaper && {
    upTo: wireMoney(cheaper.upTo, cheaper.currency),
    parts: shownParts(cheaper.parts),
  },
});
const shownOwn = (one: OwnRate) => shown(one, { id: one.id, from: one.starts_on });

/** A region of its own rates stands beside its country, such as Ontario beside Canada. */
const placesWithin = ({ country, region }: Place, own: readonly OwnRate[]): readonly Place[] => {
  if (region) return [{ country, region }];
  const regions = new Set([
    ...Object.keys(knownOf(country)?.inRegion ?? {}),
    ...own.filter((one) => one.country === country && one.region).map((one) => one.region),
  ]);
  return [{ country, region }, ...[...regions].map((one) => ({ country, region: one }))];
};

const here = Effect.gen(function* () {
  const from = yield* registrationNow;
  const own = yield* readOwnRates;
  const places = (from?.collects ?? []).flatMap(({ ratesOf }) =>
    placesWithin(ratesOf, own).map((place) => ({ ...place, isRegistered: ratesOf.region !== "" })),
  );
  // Two places can go by the rates of one, such as France for a small shop in Berlin.
  const unique = new Map(places.map((place) => [placeKey(place), place]));
  return { from, own, places: [...unique.values()] };
});

const shownFound = ({ rate, from, own }: FoundRate) =>
  own ? shownOwn(own) : shown(rate, { id: null, from: from === always ? null : from });

interface RatesOfKind {
  readonly now: ShownRate | null;
  readonly later: readonly ShownRate[];
  readonly earlier: readonly ShownRate[];
  readonly pakshis: ShownRate | null;
}

/** What counts now, what comes after it, and what Pakshi knows. What staff wrote wins from its day on. */
function ratesOfKind(
  own: readonly OwnRate[],
  { isRegistered, ...place }: Place & { readonly isRegistered: boolean },
  kind: string | null,
  today: string,
): RatesOfKind {
  const known = knownIn(place, isRegistered, kind);
  const pakshis = known.find(({ from }) => from <= today) ?? null;
  const theirs = ownIn(own, place, kind, today);
  const written = own.filter(
    (one) => placeKey(one) === placeKey(place) && one.kind === (kind ?? ""),
  );
  const later = written.filter((one) => one.starts_on > today);
  const firstOfStaff = theirs ? today : later.at(-1)?.starts_on;
  const laterOfPakshi = known.filter(
    ({ from }) => from > today && (firstOfStaff === undefined || from < firstOfStaff),
  );
  const found = theirs ?? pakshis;
  // Most goods have the rate of the country in a region that has none.
  const ofCountry =
    found || kind !== null || !place.region
      ? null
      : ratesOfKind(own, { country: place.country, region: "", isRegistered }, null, today).now;
  return {
    now: found ? shownFound(found) : ofCountry,
    later: [...laterOfPakshi.map(shownFound), ...later.map(shownOwn)].toSorted((one, other) =>
      (one.from ?? "").localeCompare(other.from ?? ""),
    ),
    earlier: written
      .filter((one) => one.starts_on <= today && one.id !== theirs?.own?.id)
      .map(shownOwn),
    pakshis: pakshis && shownFound(pakshis),
  };
}

const ratesByPlace = Effect.gen(function* () {
  const { from, own, places } = yield* here;
  if (!from) return [];
  const reader = yield* staffReader;
  const today = dayOf(yield* Clock.currentTimeMillis, from.timeZone);
  return places.map((place) => {
    const { country, region } = place;
    const theirs = own.filter((one) => one.country === country && one.region === region);
    const kinds = new Set([
      null,
      ...knownKinds.filter((kind) => knownIn(place, place.isRegistered, kind).length),
      ...theirs.map(({ kind }) => kind || null),
    ]);
    const [usual] =
      knownIn(place, place.isRegistered, null)[0]?.rate.parts ?? theirs[0]?.parts ?? [];
    return {
      country,
      region,
      name: placeInWords(place, reader),
      taxName: usual?.name ?? "",
      sources: knownOf(country)?.sources ?? [],
      kinds: [...kinds].map((kind) => ({
        kind,
        title: write(titleOf(kind), reader),
        ...ratesOfKind(own, place, kind, today),
      })),
    };
  });
});

const readUse = rowsOf(Schema.Struct({ kind: Schema.String, products: Schema.Int }));

export const showPlaces = Effect.gen(function* () {
  const from = yield* registrationNow;
  const places = yield* ratesByPlace;
  if (!from) return { issuer: null, withoutTax: [], places: [] };
  const { sql } = yield* Database;
  const used = yield* readUse(sql`SELECT coalesce(tax_class, '') AS kind,
      count(DISTINCT product) AS products
    FROM shop_variants WHERE on_sale = 1 GROUP BY 1`);
  const products = new Map(used.map((one) => [one.kind, one.products]));
  const collectsIn = (country: string) =>
    rowFor(from, taxPlaceOf({ country, region: "" })) !== undefined ||
    from.collects.some(({ place }) => placeOfKey(place).country === country);
  const countries = (yield* markets()).flatMap((market) => market.countries);
  return {
    issuer: from.id,
    withoutTax: [...new Set(countries)].filter((country) => !collectsIn(country)),
    places: places.map((place) => ({
      ...place,
      kinds: place.kinds.map((one) => ({ ...one, products: products.get(one.kind ?? "") ?? 0 })),
    })),
  };
});

/** Whether Pakshi knows the rates of a country, for the form that asks where a business collects tax. */
export const aboutCountry = ({ country }: Input<"country">) =>
  Effect.succeed({ isKnown: knownOf(taxPlaceOf({ country, region: "" }).country) !== undefined });

export const taxProblems = Effect.gen(function* () {
  const installed = (yield* Call).release.definition.shop?.taxProviders ?? {};
  const countries = yield* providerCountries;
  const from = yield* registrationNow;
  const reader = yield* staffReader;
  const unavailable = [];
  const local = new Set<string>();
  for (const { country, provider, registered } of countries) {
    if (!registered || !from) continue;
    const place = { country, region: "" };
    if (provider) {
      const found = installed[provider];
      if (!found || (yield* missingKeys(found)).length)
        unavailable.push(placeInWords(place, reader));
    } else {
      const row = rowFor(from, taxPlaceOf(place));
      if (row) local.add(placeKey(row.ratesOf));
      for (const one of from.collects)
        if (placeOfKey(one.place).country === country) local.add(placeKey(one.ratesOf));
    }
  }
  const places = yield* ratesByPlace;
  const untaxed = places
    .filter(
      ({ country, region, kinds: [usual] }) =>
        !usual?.now && (local.has(country) || local.has(placeKey({ country, region }))),
    )
    .map(({ name }) => name);
  return { untaxed, unavailable };
});

/** Those that matter somewhere where the shop collects, and all of its own. */
export const listKinds = Effect.gen(function* () {
  const { own, places } = yield* here;
  const reader = yield* staffReader;
  const kinds = new Set([
    ...knownKinds.filter((kind) =>
      places.some((place) => knownIn(place, place.isRegistered, kind).length),
    ),
    ...own.map(({ kind }) => kind).filter((kind) => kind !== "" && kind !== deliveryKind),
  ]);
  return [...kinds].map((kind) => ({ kind, title: write(titleOf(kind), reader) }));
});

const longest = 40;
const mostParts = 3;

const readParts = Effect.fnUntraced(function* (parts: Input<"save_rate">["parts"]) {
  const wrong = (key: "tax.name" | "tax.percent", field: string) =>
    staffRefusal("invalid", forStaff.said(key), { fields: [field] });
  if (parts.length > mostParts) return yield* wrong("tax.percent", "parts");
  return yield* Effect.forEach(parts, ({ name: typed, percent }) => {
    const name = typed.trim();
    const ppm = ppmIn(percent);
    if (!name || name.length > longest) return wrong("tax.name", "parts");
    if (ppm === undefined || ppm < 0 || ppm > million) return wrong("tax.percent", "parts");
    return Effect.succeed({ name, ppm });
  });
});

const isPlace = ({ country, region }: Place) => {
  const form = placeForm(country, readerOf("en", {}));
  return form !== undefined && (region === "" || form.regions.some(({ code }) => code === region));
};

export const saveRate = Effect.fnUntraced(function* (input: Input<"save_rate">) {
  const { sql } = yield* Database;
  const { country, region, from, cheaper } = input;
  if (!isPlace(input))
    return yield* staffRefusal("invalid", forStaff.said("tax.place"), { fields: ["country"] });
  if (!isDay(from))
    return yield* staffRefusal("invalid", forStaff.said("tax.day"), { fields: ["from"] });
  const typed = input.kind?.trim().slice(0, longest) ?? "";
  const kind = typed && (yield* kindNamed(typed));
  const parts = writeParts(yield* readParts(input.parts));
  if (
    cheaper &&
    (cheaper.upTo.$money[0] <= 0 ||
      !(yield* markets()).some((market) => market.currency === cheaper.upTo.$money[1]))
  )
    return yield* staffRefusal("invalid", forStaff.said("tax.upTo"), { fields: ["cheaper"] });
  const upTo = cheaper && {
    upTo: cheaper.upTo.$money[0],
    currency: cheaper.upTo.$money[1],
    parts: yield* readParts(cheaper.parts),
  };
  const id = `${placeKey(input)}/${kind}/${from}`;
  const rate = { parts, cheaper: upTo && writeCheaper(upTo) };
  yield* sql`INSERT INTO shop_tax_rates
      ${sql.insert({ id, country, region, kind, starts_on: from, ...rate })}
    ON CONFLICT (id) DO UPDATE SET ${sql.update(rate)}`;
  return { id };
});

const findOwn = (id: string) => Effect.map(readOwnRates, (all) => all.find((one) => one.id === id));

export const deleteRate = Effect.fnUntraced(function* (input: Input<"delete_rate">) {
  const { sql } = yield* Database;
  const found = yield* findOwn(input.id);
  if (!found) return yield* staffRefusal("not_found", forStaff.said("tax.gone"));
  yield* checkUnused(input, found.kind);
  yield* sql`DELETE FROM shop_tax_rates WHERE id = ${input.id}`;
});

const inOneLine = (parts: readonly TaxPart[]) =>
  parts.length
    ? parts.map(({ name, ppm }) => `${name} ${percentOf(ppm)}%`).join(" + ")
    : { $says: forStaff.said("tax.exempt") };

/** A rate that staff wrote, for the activity log. */
export const rateThing: ReadThing<Database> = Effect.fnUntraced(function* (input, done) {
  const found = yield* findOwn(idIn(input) || idIn(done ?? null));
  if (!found) return null;
  const { id, kind, starts_on: startsOn, parts, cheaper } = found;
  return {
    kind: "tax_rate",
    id,
    name: titleOf(kind || null),
    needs: "settings.edit",
    fields: {
      place: {
        label: forStaff.said("log.place"),
        value: placeInWords(found, readerOf("en", {})),
      },
      rate: { label: forStaff.said("log.rate"), value: inOneLine(parts) },
      cheaper: {
        label: forStaff.said("log.cheaper"),
        value: cheaper && inOneLine(cheaper.parts),
      },
      startsOn: { label: forStaff.said("log.startsOn"), value: startsOn },
    },
  };
});
