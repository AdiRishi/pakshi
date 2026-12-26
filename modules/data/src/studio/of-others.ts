import type { Json } from "@repo/definition/wire";
import { Call, checkRights, staffRefusal, tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { published } from "../contract/published.ts";
import type { Collection } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";

/** No field can have such a name, so it is the filter of another module, such as "shop.stock". */
export const isOfOthers = (name: string) => name.includes(".");

/** Asks the other modules which entries fit a filter of theirs, for somebody who may use it. */
export const askOthers = Effect.fnUntraced(function* (
  { name: collection }: Collection,
  filter: string,
  wanted: Json,
) {
  const answers = yield* tell(published, "fitting", { collection, filter, wanted });
  const found = answers.find((answer) => answer !== null);
  const { staff } = yield* Call;
  if (!found || !staff)
    return yield* staffRefusal("invalid", forStaff.said("filterGone"), { fields: [filter] });
  yield* checkRights(staff, found.needs);
  return found;
});
