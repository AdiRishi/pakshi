import type { Json, WireMoney } from "@repo/definition/wire";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { InOneLanguage } from "./convert.ts";

/** What a variant costs, by the ID that it gets in the shop. */
export interface ImportedPrice {
  readonly variant: string;
  readonly price: WireMoney | null;
  readonly recommended: WireMoney | null;
}

const readVariants = Schema.decodeUnknownOption(Schema.Array(Schema.JsonObject));
const Money = Schema.Struct({
  $money: Schema.Tuple([Schema.Int, Schema.String]),
});
const readMoney = Schema.decodeUnknownOption(Money);
const moneyIn = (value: Json | undefined) => Option.getOrNull(readMoney(value));

const readOptions = Schema.decodeUnknownOption(
  Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
);

/** What tells a variant from the others of its product: its options, or that it is the only one. */
const nameOf = (options: Json | undefined) =>
  JSON.stringify(
    Option.getOrElse(readOptions(options), () => []).map(({ name, value }) => [name, value]),
  );

/**
 * Takes the prices out of the variants of a product, because they aren't a part of it. Each variant gets
 * the same ID at every import, so that it keeps its stock and stays in the carts that have it.
 */
export function splitPrices(
  languages: readonly InOneLanguage[],
  idOf: (variant: string) => string,
) {
  const prices = new Map<string, ImportedPrice>();
  const without = languages.map((one): InOneLanguage => {
    const variants = Option.getOrUndefined(readVariants(one.values["variants"]));
    if (!variants) return one;
    const times = new Map<string, number>();
    const kept = variants.map(({ price, recommended, ...variant }) => {
      const name = nameOf(variant["options"]);
      const before = times.get(name) ?? 0;
      times.set(name, before + 1);
      const id = idOf(before ? `${name} ${before + 1}` : name);
      if (!prices.has(id))
        prices.set(id, {
          variant: id,
          price: moneyIn(price),
          recommended: moneyIn(recommended),
        });
      return { id, ...variant };
    });
    return { ...one, values: { ...one.values, variants: kept } };
  });
  return { languages: without, prices: [...prices.values()] };
}
