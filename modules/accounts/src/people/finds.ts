import { Call, type Database, type Finds } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { forStaff } from "../texts/staff/index.ts";
import { listAccounts } from "./list.ts";

/** The people with an account, by their name, their address or their phone number. */
export const findPeople: Finds<Database> = Effect.gen(function* () {
  if (!(yield* Call).release.definition.accounts) return [];
  return [
    {
      needs: "people.read",
      label: forStaff.said("find.people"),
      find: Effect.fnUntraced(function* (search, limit) {
        const { items } = yield* listAccounts({ search, limit, cursor: null });
        return items.map(({ id, name, email }) => ({
          title: name || email,
          ...(name && { hint: email }),
          opens: { place: "person", id },
        }));
      }),
    },
  ];
});
