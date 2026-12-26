import { Call, type Database, type Finds, type Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Books } from "../books/books.ts";
import { forStaff } from "../texts/staff/index.ts";
import { searchPayments } from "./payments.ts";

/** Payments by what was bought, by whom, or how much it was. */
export const findPayments: Finds<Books | Database | Site> = Effect.gen(function* () {
  if (!(yield* Call).release.definition.payments) return [];
  return [
    {
      needs: "payments.read",
      label: forStaff.said("find.payments"),
      find: Effect.fnUntraced(function* (search, most) {
        const { items } = yield* searchPayments({ search, show: "all", cursor: null, limit: most });
        return items.map(({ id, title, buyer }) => ({
          title,
          hint: buyer.name ?? buyer.email,
          opens: { place: "payment", id },
        }));
      }),
    },
  ];
});
