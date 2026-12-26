import type { Database, Finds } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { forStaff } from "../texts/staff/index.ts";
import { list } from "./team.ts";

/** Colleagues by their name or their address. A team is small enough to look through. */
export const findColleagues: Finds<Database> = Effect.succeed([
  {
    needs: "staff.edit",
    label: forStaff.said("find.team"),
    find: Effect.fnUntraced(function* (search, most) {
      const { members } = yield* list;
      const words = search.toLowerCase().split(/\s+/u).filter(Boolean);
      return members
        .filter(({ name, email }) =>
          words.every((word) => `${name}\n${email}`.toLowerCase().includes(word)),
        )
        .slice(0, most)
        .map(({ name, email }) => ({ title: name, hint: email, opens: { place: "team" } }));
    }),
  },
]);
