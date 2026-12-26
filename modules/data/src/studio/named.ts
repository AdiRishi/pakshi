import { type Permission, permissionOn, type Where } from "@repo/definition";
import { Call, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Collections } from "../schema/collections.ts";
import type { ShownCollection } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";

/**
 * What somebody has to be allowed to read to know a filter: the customer that it names, the person
 * or the amount. Whoever may only see the records themselves gets no view that names one of these.
 */
export const namedIn = Effect.fnUntraced(function* (
  { definition: { fields } }: ShownCollection,
  where: Where,
) {
  const { release } = yield* Call;
  const collections = yield* (yield* Collections).forStaff;
  const names: Permission[] = [];
  for (const name of Object.keys(where)) {
    const field = fields[name];
    if (name === "accountId") names.push("people.read");
    if (name === "paymentId") names.push("payments.read");
    if (field?.kind === "money" && release.definition.payments) names.push("payments.read");
    if (field?.kind !== "reference") continue;
    if (!collections.has(field.to))
      return yield* staffRefusal("invalid", forStaff.said("collectionGone"), {
        collection: field.to,
      });
    names.push(permissionOn(field.to, "read"));
  }
  return [...new Set(names)];
});
