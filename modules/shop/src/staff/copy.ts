import { copiedEntryThing, copyOfEntry, openDraft } from "@repo/data";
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

interface Copied {
  readonly collection: string;
  readonly id: string;
  readonly copy: string;
  readonly items: readonly (readonly [from: string, to: string])[];
}
/** Its variants are new, so they are counted by themselves. They cost what those of the original do. */
export const pricesOfCopy = Effect.fnUntraced(function* ({ collection, id, copy, items }: Copied) {
  if (collection !== productsCollection) return;
  const variants = new Set(yield* variantsInDraft(id));
  yield* copyPrices(
    copy,
    items.filter(([from]) => variants.has(from)),
  );
});

/** A Studio that was open during an update still asks for this. `content.copy` took its place. */
export const copyProduct = Effect.fnUntraced(function* ({
  product,
  copy,
}: StaffInput<"shop.copy_product">) {
  const [language] = (yield* Call).release.definition.languages;
  const original = { collection: productsCollection, id: product };
  const { revision } = yield* openDraft(original, language);
  yield* copyOfEntry({ ...original, revision, copy });
  return null;
}, transaction);

const readCopy = Schema.decodeUnknownOption(Schema.Struct({ copy: Schema.String }));
export const copiedProductThing: ReadThing<
  Exclude<Effect.Services<ReturnType<typeof copiedEntryThing>>, Call>
> = (input) =>
  copiedEntryThing({
    collection: productsCollection,
    copy: Option.getOrElse(readCopy(input), () => ({ copy: "" })).copy,
  });
