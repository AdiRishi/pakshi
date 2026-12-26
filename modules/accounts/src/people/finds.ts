import { Call, type Database, type Finds, type Modules } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { forStaff } from "../texts/staff/index.ts";
import { listAccounts } from "./list.ts";
import { nameOf } from "./thing.ts";

/** Everybody, by their name, their address or their phone number. */
export const findPeople: Finds<Database | Modules> = Effect.gen(function* () {
  const { accounts, shop } = (yield* Call).release.definition;
  if (!accounts && !shop) return [];
  return [
    {
      needs: "people.read",
      label: forStaff.said("find.people"),
      find: Effect.fnUntraced(function* (search, limit) {
        const { items } = yield* listAccounts({ search, limit, cursor: null });
        return items.map((person) => {
          const title = nameOf(person);
          const hint = person.email ?? person.phone;
          return {
            title,
            ...(hint !== null && hint !== title && { hint }),
            opens: { place: "person", id: person.id },
          };
        });
      }),
    },
  ];
});
