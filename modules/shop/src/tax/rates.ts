import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import type { TaxPlace } from "../rules/tax-area.ts";
import { type AppliedRate, deliveryKind, type Rate } from "../rules/tax.ts";
import { always, type KnownKind, knownKinds, knownOf } from "./known.ts";

const Parts = Schema.Array(Schema.Struct({ name: Schema.String, ppm: Schema.Int }));
const PartsText = Schema.fromJsonString(Parts);
const CheaperText = Schema.fromJsonString(
  Schema.Struct({ upTo: Schema.Int, currency: Schema.String, parts: Parts }),
);
export const writeParts = Schema.encodeSync(PartsText);
export const writeCheaper = Schema.encodeSync(CheaperText);

const OwnRate = Schema.Struct({
  id: Schema.String,
  country: Schema.String,
  region: Schema.String,
  /** Empty for what most goods are. */
  kind: Schema.String,
  starts_on: Schema.String,
  parts: PartsText,
  cheaper: Schema.NullOr(CheaperText),
});
export type OwnRate = typeof OwnRate.Type;

/** The rates that staff wrote, the latest first. */
export const readOwnRates = Effect.gen(function* () {
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: OwnRate,
    execute: () => sql`SELECT id, country, region, kind, starts_on, parts, cheaper
      FROM shop_tax_rates ORDER BY starts_on DESC`,
  });
  return yield* Effect.orDie(read());
});

export const isKnownKind = (kind: string): kind is KnownKind =>
  knownKinds.some((one) => one === kind);

/** A rate, with the row of staff or the day from which Pakshi's holds. */
export interface FoundRate {
  readonly rate: Rate;
  readonly from: string;
  readonly own: OwnRate | null;
}

/** What staff wrote for exactly this place, if its day has come. */
export function ownIn(
  own: readonly OwnRate[],
  { country, region }: TaxPlace,
  kind: string | null,
  on: string,
): FoundRate | null {
  const found = own.find(
    (one) =>
      one.country === country &&
      one.region === region &&
      one.kind === (kind ?? "") &&
      one.starts_on <= on,
  );
  return found ? { rate: found, from: found.starts_on, own: found } : null;
}

/**
 * Pakshi's rates for exactly this place, the latest first. `isRegistered` says whether the business is
 * registered in the region, and not only in the country.
 */
export function knownIn(
  { country, region }: TaxPlace,
  isRegistered: boolean,
  kind: string | null,
): readonly FoundRate[] {
  const there = knownOf(country);
  const rates = region
    ? (there?.inRegion[region] ?? (isRegistered ? there?.ifRegistered[region] : undefined))
    : there;
  const dated = kind === null ? rates?.usual : isKnownKind(kind) ? rates?.kinds[kind] : undefined;
  return (dated ?? []).map((one) => ({ ...one, own: null }));
}

/**
 * The rate for a buyer. A region comes before its country, and what staff wrote for a kind before what
 * Pakshi knows. A kind without a rate has what most goods have. A delivery has none unless somebody has
 * written one.
 */
export function rateFor(
  own: readonly OwnRate[],
  kind: string | null,
  ratesOf: TaxPlace,
  to: TaxPlace,
  on: string,
): AppliedRate | null {
  const apply = (
    { rate, own: merchant, from }: FoundRate,
    place: TaxPlace,
    category: string | null,
  ): AppliedRate => ({
    parts: rate.parts,
    cheaper: rate.cheaper,
    source: {
      ...place,
      kind: category,
      id: merchant?.id ?? null,
      from: !merchant && from === always ? null : from,
    },
  });
  const { country } = ratesOf;
  const region = ratesOf.region || (to.country === country ? to.region : "");
  const places = (region ? [region, ""] : [""]).map((one) => ({ country, region: one }));
  const ofStaff = (place: TaxPlace, wanted: string | null) => ownIn(own, place, wanted, on);
  const ofPakshi = (place: TaxPlace, wanted: string | null) =>
    knownIn(place, ratesOf.region === place.region, wanted).find(({ from }) => from <= on);
  if (kind !== null) {
    for (const find of [ofStaff, ofPakshi])
      for (const place of places) {
        const found = find(place, kind);
        if (found) return apply(found, place, kind);
      }
    if (kind === deliveryKind) return null;
  }
  for (const place of places) {
    const found = ofStaff(place, null) ?? ofPakshi(place, null);
    if (found) return apply(found, place, null);
  }
  return null;
}
