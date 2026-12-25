import { copyEntry } from "@repo/data";
import { productsCollection } from "@repo/definition";
import * as Effect from "effect/Effect";

import type { StaffInput } from "../contract/staff.ts";

/** Its variants are new, so they are counted by themselves. */
export const copyProduct = Effect.fnUntraced(function* ({
  product,
  copy,
}: StaffInput<"shop.copy_product">) {
  yield* copyEntry({ collection: productsCollection, id: product }, { id: copy });
  return null;
});
