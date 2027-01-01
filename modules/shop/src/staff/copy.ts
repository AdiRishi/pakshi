import { copyEntry, thingOf } from "@repo/data";
import { drafts } from "@repo/data/contract";
import { productsCollection } from "@repo/definition";
import { ask, Call, type ReadThing, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { StaffInput } from "../contract/staff.ts";
import { copyPrices } from "../prices/set.ts";

const readVariants = Schema.decodeUnknownEffect(
  Schema.Struct({ variants: Schema.NullOr(Schema.Array(Schema.Struct({ id: Schema.String }))) }),
);
/** The variants of a product as staff have written them, in their order. */
const variantsInDraft = Effect.fnUntraced(function* (product: string) {
  const [language] = (yield* Call).release.definition.languages;
  const draft = yield* ask(drafts, "get", {
    collection: productsCollection,
    by: { id: product },
    language,
    withPrivate: false,
  });
  if (!draft) return [];
  const { variants } = yield* Effect.orDie(readVariants(draft));
  return (variants ?? []).map(({ id }) => id);
});

/** Its variants are new, so they are counted by themselves. They cost what those of the original do. */
export const copyProduct = Effect.fnUntraced(function* ({
  product,
  copy,
}: StaffInput<"shop.copy_product">) {
  yield* copyEntry({ collection: productsCollection, id: product }, { id: copy });
  const originals = yield* variantsInDraft(product);
  const copies = yield* variantsInDraft(copy);
  yield* copyPrices(
    copy,
    originals.flatMap((from, place) => {
      const to = copies[place];
      return to === undefined ? [] : [[from, to] as const];
    }),
  );
  return null;
}, transaction);

const readCopy = Schema.decodeUnknownOption(Schema.Struct({ copy: Schema.String }));
export const copiedProductThing: ReadThing<
  Exclude<Effect.Services<ReturnType<typeof thingOf>>, Call>
> = (input) =>
  thingOf({
    collection: productsCollection,
    id: Option.getOrElse(readCopy(input), () => ({ copy: "" })).copy,
  });
