import { labelOf, type Permission } from "@repo/definition";
import type { Said } from "@repo/definition/texts";
import { fallbackOf, holdsMoney, isNothing, type Stored, storedOr } from "@repo/fields";
import { Call, mayDo, rightsBehind, staffRefusal, tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Predicate from "effect/Predicate";

import { accounts } from "../contract/index.ts";
import { accountFields } from "../fields/kinds.ts";
import { forStaff } from "../texts/staff/index.ts";
import { visibleRecords } from "./references.ts";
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

interface Opened {
  readonly needs: Permission;
  readonly label: string | Said;
}
const refuseHidden = Effect.fnUntraced(function* (
  rights: Parameters<typeof mayDo>[0],
  says: "person.opensMore" | "person.joinsMore",
  all: readonly Opened[],
) {
  const hidden = all.filter(({ needs }) => !mayDo(rights, needs));
  if (!hidden.length) return;
  const things = [...new Map(hidden.map(({ label }) => [JSON.stringify(label), label])).values()];
  return yield* staffRefusal("not_allowed", forStaff.said(says, { things: { all: things } }));
});

/**
 * Whoever sets the address of a person could sign in as them. So a member of staff needs to see in
 * Studio all that this account would show. The site's own code may do it.
 */
export const checkOpens = Effect.fnUntraced(function* (person: PersonRow) {
  const rights = yield* rightsBehind;
  if (!rights) return;
  const opened = yield* tell(accounts, "opens", ownerOf(person));
  yield* refuseHidden(rights, "person.opensMore", [...(yield* ownOpens(person)), ...opened.flat()]);
});

/**
 * Whoever belongs to a family may open what the family may. So staff let somebody join only if they see
 * all of that, as if they gave the access themselves. A button of the site may, as with `access.give`.
 */
export const checkJoins = Effect.fnUntraced(function* (before: Stored, next: Stored) {
  const { staff, release } = yield* Call;
  const own = accountFields(release.definition);
  const opened = yield* Effect.forEach(
    Object.entries(own),
    Effect.fnUntraced(function* ([name, field]) {
      if (field.kind !== "reference") return [];
      const idsIn = (stored: Stored) =>
        [storedOr(name, field, stored)].flat().filter(Predicate.isString);
      const known = new Set(idsIn(before));
      const ids = idsIn(next).filter((id) => !known.has(id));
      if (!ids.length) return [];
      const links = ids.map((id) => ({ collection: field.to, id }));
      if (!links.every(yield* visibleRecords(links)))
        return yield* staffRefusal("invalid", forStaff.said("person.gone"), { fields: [name] });
      return staff ? yield* tell(accounts, "joins", { collection: field.to, ids }) : [];
    }),
  );
  if (!staff) return;
  yield* refuseHidden(staff, "person.joinsMore", opened.flat(2));
});

export const tellReferencesChanged = Effect.fnUntraced(function* (
  before: Stored,
  { id, fields }: PersonRow,
) {
  const own = accountFields((yield* Call).release.definition);
  const changed = Object.entries(own).some(
    ([name, field]) =>
      field.kind === "reference" &&
      !Equal.equals(storedOr(name, field, before), storedOr(name, field, fields)),
  );
  if (changed) yield* tell(accounts, "referencesChanged", { subject: { account: id } });
});
