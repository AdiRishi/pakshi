import { checkNamedLinks } from "@repo/accounts";
import { type Permission, permissionOn } from "@repo/definition";
import { holdsMoney } from "@repo/fields";
import { Call, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Collections } from "../schema/collections.ts";
import type { ShownCollection } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { askOthers, isOfOthers } from "./of-others.ts";
import type { Asked } from "./search.ts";

/**
 * What somebody has to be allowed to read to know a filter and an order: the customer that they name,
 * the person or the amount. Whoever may only see the records themselves gets no view that names one of these.
 */
export const namedIn = Effect.fnUntraced(function* (
  collection: ShownCollection,
  { where, orderBy }: Pick<Asked, "where" | "orderBy">,
) {
  const { release } = yield* Call;
  const collections = yield* Collections.forStaff;
  const { fields } = collection.definition;
  yield* checkNamedLinks(fields, where);
  const names: Permission[] = [];
  for (const [name, wanted] of Object.entries(where))
    if (isOfOthers(name)) names.push((yield* askOthers(collection, name, wanted)).needs);
  for (const name of [...Object.keys(where), ...orderBy.map(([one]) => one)]) {
    const field = fields[name];
    if (name === "accountId") names.push("people.read");
    if (name === "paymentId") names.push("payments.read");
    if (field && holdsMoney(field) && release.definition.payments) names.push("payments.read");
    if (field?.kind === "account") names.push("people.read");
    if (field?.kind !== "reference") continue;
    if (!collections.has(field.to))
      return yield* staffRefusal("invalid", forStaff.said("collectionGone"), {
        collection: field.to,
      });
    if (!collections.get(field.to)?.staffScope) names.push(permissionOn(field.to, "read"));
  }
  return [...new Set(names)];
});
