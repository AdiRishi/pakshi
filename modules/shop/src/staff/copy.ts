import { copyEntry, thingOf } from "@repo/data";
import { productsCollection } from "@repo/definition";
import type { Call, ReadThing } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { StaffInput } from "../contract/staff.ts";

/** Its variants are new, so they are counted by themselves. */
export const copyProduct = Effect.fnUntraced(function* ({
  product,
  copy,
}: StaffInput<"shop.copy_product">) {
  yield* copyEntry({ collection: productsCollection, id: product }, { id: copy });
  return null;
});

const readCopy = Schema.decodeUnknownOption(Schema.Struct({ copy: Schema.String }));
export const copiedProductThing: ReadThing<
  Exclude<Effect.Services<ReturnType<typeof thingOf>>, Call>
> = (input) =>
  thingOf({
    collection: productsCollection,
    id: Option.getOrElse(readCopy(input), () => ({ copy: "" })).copy,
  });
