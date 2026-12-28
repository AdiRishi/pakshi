import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { Carrier } from "../contract/couriers.ts";
import type { Location } from "../contract/stock.ts";
import { pricedBy, Step } from "../rules/delivery-price.ts";

const Translated = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));
const Names = Schema.fromJsonString(Schema.Array(Schema.String));

const ZoneRow = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  countries: Names,
  regions: Names,
  postcodes: Names,
  revision: Schema.Int,
});
const readZones = rowsOf(ZoneRow);
export const writeZone = Schema.encodeSync(ZoneRow.mapFields(Struct.omit(["id", "revision"])));

const DeliveryRow = Schema.Struct({
  id: Schema.String,
  name: Translated,
  help: Translated,
  goes_to: Names,
  not_to: Names,
  collects: Schema.BooleanFromBit,
  market: Schema.String,
  location: Schema.NullOr(Schema.String),
  carrier: Schema.NullOr(Schema.fromJsonString(Carrier)),
  currency: Schema.String,
  priced_by: Schema.Literals(pricedBy),
  steps: Schema.fromJsonString(Schema.Array(Step)),
  grams_without: Schema.Int,
  free_from: Schema.NullOr(Schema.Int),
  not_for: Names,
  revision: Schema.Int,
});
export type DeliveryRow = typeof DeliveryRow.Type;
const readDeliveries = rowsOf(DeliveryRow);
export const writeDelivery = Schema.encodeSync(
  DeliveryRow.mapFields(Struct.omit(["id", "revision"])),
);

interface Seen {
  readonly id: string;
  /** Zero if there was none. */
  readonly revision: number;
}

/**
 * Writes a method or a zone, unless it is another one now than whoever changed it saw. The same save
 * can come twice when its answer got lost. Says whether it is stored.
 */
export const writeSeen = Effect.fnUntraced(function* (
  table: "shop_deliveries" | "shop_zones",
  { id, revision }: Seen,
  row: Readonly<Record<string, string | number | null>>,
) {
  const { sql } = yield* Database;
  const into = sql(table);
  const [saved] =
    revision === 0
      ? yield* sql`INSERT INTO ${into} ${sql.insert({ id, ...row, revision: 1 })}
          ON CONFLICT DO NOTHING RETURNING id`
      : yield* sql`UPDATE ${into} SET ${sql.update(row)}, revision = revision + 1
          WHERE id = ${id} AND revision = ${revision} RETURNING id`;
  if (saved) return true;
  const isSame = Object.entries(row).map(([name, value]) => sql`${sql(name)} IS ${value}`);
  const [again] = yield* sql`SELECT 1 FROM ${into}
    WHERE id = ${id} AND revision = ${revision + 1} AND ${sql.and(isSame)}`;
  return again !== undefined;
});

/** Deletes one as somebody saw it. Says whether it is gone, also if it was already. */
export const deleteSeen = Effect.fnUntraced(function* (
  table: "shop_deliveries" | "shop_zones",
  { id, revision }: Seen,
) {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM ${sql(table)} WHERE id = ${id} AND revision = ${revision}`;
  const [left] = yield* sql`SELECT 1 FROM ${sql(table)} WHERE id = ${id}`;
  return left === undefined;
});

export const serves = (location: Location | null | undefined, pickup: boolean) =>
  location?.active && location.address && (!pickup || location.pickup);

/** The places that staff named, by their names. */
export const listZones = Effect.gen(function* () {
  const { sql } = yield* Database;
  return yield* Effect.orDie(readZones(sql`SELECT * FROM shop_zones ORDER BY name, id`));
});

const readWeights = rowsOf(
  Schema.Struct({ id: Schema.String, grams: Schema.NullOr(Schema.Finite) }),
);

/** What some variants weigh, as their products were last published. `null` if nobody has said it. */
export const weightsOf = Effect.fnUntraced(function* (variants: readonly string[]) {
  const { sql } = yield* Database;
  const rows = yield* readWeights(sql`SELECT v.id, v.grams
    FROM json_each(${JSON.stringify(variants)}) wanted JOIN shop_variants v ON v.id = wanted.value`);
  const grams = new Map(rows.map((row) => [row.id, row.grams]));
  return (variant: string) => grams.get(variant) ?? null;
});

/** All ways of delivery in a market. The one that begins with the lowest price is first. */
export const listDeliveries = Effect.fnUntraced(function* ({
  id,
  currency,
}: {
  readonly id: string;
  readonly currency: string;
}) {
  const { sql } = yield* Database;
  return yield* Effect.orDie(
    readDeliveries(sql`SELECT * FROM shop_deliveries WHERE market = ${id} AND currency = ${currency}
      ORDER BY steps ->> '$[0].price', id`),
  );
});

/** A text in one language, or in the first one of the site. */
export const inLanguage = (
  texts: { readonly [language: string]: string },
  language: string,
  first: string,
) => texts[language] ?? texts[first] ?? "";
