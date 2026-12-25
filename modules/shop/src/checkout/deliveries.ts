import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const Translated = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));
const DeliveryRow = Schema.Struct({
  id: Schema.String,
  name: Translated,
  help: Translated,
  countries: Schema.fromJsonString(Schema.Array(Schema.String)),
  collects: Schema.BooleanFromBit,
  currency: Schema.String,
  price: Schema.Int,
  free_from: Schema.NullOr(Schema.Int),
});
export type DeliveryRow = typeof DeliveryRow.Type;
const decode = Schema.decodeUnknownEffect(Schema.Array(DeliveryRow));

/** All ways of delivery in the shop's currency, the cheapest first. */
export const listDeliveries = Effect.fnUntraced(function* (currency: string) {
  const { sql } = yield* Database;
  return yield* Effect.orDie(
    decode(
      yield* sql<object>`SELECT * FROM shop_deliveries WHERE currency = ${currency}
        ORDER BY price, id`,
    ),
  );
});

export const goesTo = ({ collects, countries }: DeliveryRow, country: string) =>
  collects || countries.includes(country);

/** A text in one language, or in the first one of the site. */
export const inLanguage = (
  texts: { readonly [language: string]: string },
  language: string,
  first: string,
) => texts[language] ?? texts[first] ?? "";
