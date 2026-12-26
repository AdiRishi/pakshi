import { describeThing } from "@repo/definition/values";
import { Call, type Database, type Finds } from "@repo/module/runtime";
import type { Books } from "@repo/payments";
import * as Effect from "effect/Effect";

import { forStaff } from "../texts/staff/index.ts";
import { listOrders } from "./orders.ts";

/** Orders by their number and their buyer. */
export const findOrders: Finds<Books | Database> = Effect.gen(function* () {
  if (!(yield* Call).release.definition.shop) return [];
  return [
    {
      needs: "orders.read",
      label: forStaff.said("find.orders"),
      find: Effect.fnUntraced(function* (search, most) {
        const { items } = yield* listOrders({ status: null, search, cursor: null }, most);
        return items.map(({ id, number, buyer, things: [first], paidAt }) => ({
          title: [number, buyer.name || buyer.email].filter(Boolean).join(" "),
          hint: first ? describeThing(first) : null,
          at: paidAt,
          opens: { place: "order", id },
        }));
      }),
    },
  ];
});
