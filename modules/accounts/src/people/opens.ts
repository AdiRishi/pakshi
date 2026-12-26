import { labelOf } from "@repo/definition";
import { fallbackOf, holdsMoney, isNothing, storedOr } from "@repo/fields";
import { Call, mayDo, rightsBehind, staffRefusal, tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { accounts } from "../contract/index.ts";
import { accountFields } from "../fields/kinds.ts";
import { forStaff } from "../texts/staff/index.ts";
import { ownerOf, type PersonRow } from "./rows.ts";

/** The site's own fields that only some staff may set, because they open something on its pages. */
const ownOpens = Effect.fnUntraced(function* ({ fields }: PersonRow) {
  const { definition } = (yield* Call).release;
  return Object.entries(accountFields(definition)).flatMap(([name, field]) => {
    const value = storedOr(name, field, fields);
    const isChosen = !isNothing(value) && value !== fallbackOf(field);
    const label = labelOf(name, field);
    return [
      ...(field.changeNeeds && isChosen ? [{ needs: field.changeNeeds, label }] : []),
      ...(holdsMoney(field) && !isNothing(value)
        ? [{ needs: "payments.read" as const, label }]
        : []),
    ];
  });
});

/**
 * Whoever sets the address of a person could sign in as them. So a member of staff needs to see in
 * Studio all that this account would show. The site's own code may do it.
 */
export const checkOpens = Effect.fnUntraced(function* (person: PersonRow) {
  const rights = yield* rightsBehind;
  if (!rights) return;
  const opened = yield* tell(accounts, "opens", ownerOf(person));
  const hidden = [...(yield* ownOpens(person)), ...opened.flat()].filter(
    ({ needs }) => !mayDo(rights, needs),
  );
  if (!hidden.length) return;
  const things = [...new Map(hidden.map(({ label }) => [JSON.stringify(label), label])).values()];
  return yield* staffRefusal(
    "not_allowed",
    forStaff.said("person.opensMore", { things: { all: things } }),
  );
});
