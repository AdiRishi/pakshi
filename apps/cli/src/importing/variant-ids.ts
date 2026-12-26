import type { Json } from "@repo/definition/wire";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const readVariants = Schema.decodeUnknownOption(Schema.Array(Schema.JsonObject));
const readOptions = Schema.decodeUnknownOption(
  Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
);

/** What tells a variant from the others of its product: its options, or that it is the only one. */
const nameOf = (options: Json | undefined) =>
  JSON.stringify(
    Option.getOrElse(readOptions(options), () => []).map(({ name, value }) => [name, value]),
  );

/**
 * Gives each variant of a product the same ID at every import, so that it keeps its stock and stays in
 * the carts that have it.
 */
export function withVariantIds(
  values: { readonly [name: string]: Json },
  idOf: (variant: string) => string,
) {
  const variants = Option.getOrUndefined(readVariants(values["variants"]));
  if (!variants) return values;
  const times = new Map<string, number>();
  return {
    ...values,
    variants: variants.map((variant) => {
      const name = nameOf(variant["options"]);
      const before = times.get(name) ?? 0;
      times.set(name, before + 1);
      return { id: idOf(before ? `${name} ${before + 1}` : name), ...variant };
    }),
  };
}
