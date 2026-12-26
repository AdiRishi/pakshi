import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const Translated = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));
const Names = Schema.fromJsonString(Schema.Array(Schema.String));

const ZoneRow = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  countries: Names,
  regions: Names,
  postcodes: Names,
});
const readZones = rowsOf(ZoneRow);

const DeliveryRow = Schema.Struct({
  id: Schema.String,
  name: Translated,
  help: Translated,
  goes_to: Names,
  not_to: Names,
  collects: Schema.BooleanFromBit,
  currency: Schema.String,
  price: Schema.Int,
  free_from: Schema.NullOr(Schema.Int),
});
const readDeliveries = rowsOf(DeliveryRow);

/** The places that staff named, by their names. */
export const listZones = Effect.gen(function* () {
  const { sql } = yield* Database;
  return yield* Effect.orDie(readZones(sql`SELECT * FROM shop_zones ORDER BY name, id`));
});

/** All ways of delivery in the shop's currency, the cheapest first. */
export const listDeliveries = Effect.fnUntraced(function* (currency: string) {
  const { sql } = yield* Database;
  return yield* Effect.orDie(
    readDeliveries(sql`SELECT * FROM shop_deliveries WHERE currency = ${currency}
      ORDER BY price, id`),
  );
});

/** A text in one language, or in the first one of the site. */
export const inLanguage = (
  texts: { readonly [language: string]: string },
  language: string,
  first: string,
) => texts[language] ?? texts[first] ?? "";
