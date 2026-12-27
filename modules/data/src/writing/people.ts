import { pointingOf } from "@repo/accounts";
import type { SiteDefinition } from "@repo/definition";
import { inEnglish } from "@repo/definition/texts";
import { Refusal } from "@repo/module/runtime";

import { forVisitors } from "../texts/index.ts";
import { deletedOf } from "./deleting.ts";
import type { Step } from "./steps.ts";

/**
 * Follows `whenDeleted` in the fields of people, such as the family that somebody belongs to. `names`
 * are the collections from which a batch deletes, and `stoppable` those where people can stop it.
 */
export function followPeople(
  definition: SiteDefinition,
  {
    names,
    stoppable,
    now,
  }: {
    readonly names: readonly string[];
    readonly stoppable: readonly string[];
    readonly now: number;
  },
) {
  const all = pointingOf(definition);
  const cleared = all.filter(
    ({ to, whenDeleted }) => whenDeleted === "clear" && names.includes(to),
  );
  return {
    cleared: new Set(cleared.map(({ to }) => to)),
    steps: cleared.map(({ to, clear }): Step => ({ text: clear(deletedOf(to), now) })),
    rules: all
      .filter(({ to, whenDeleted }) => whenDeleted === "refuse" && stoppable.includes(to))
      .map(({ field, label, to, find }): Step => {
        const says = forVisitors.said("peopleNeed", { field: label });
        return {
          refusal: new Refusal({
            code: "in_use",
            message: inEnglish(says),
            fix: `accounts.${field} points at what you delete from ${to}. Change those accounts first, or set whenDeleted: "clear" on accounts.${field}.`,
            says,
            collection: to,
          }),
          text: find(deletedOf(to)),
        };
      }),
  };
}
