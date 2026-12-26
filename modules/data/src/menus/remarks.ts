import type { SiteDefinition } from "@repo/definition";
import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { MenuLink } from "../contract/staff/menus.ts";
import { readKeptMenus } from "./stored.ts";

/** What staff wrote in a language that another release makes less of, and what it lacks then. */
export const menuRemarks = Effect.fn("data.menuRemarks")(
  function* (live: SiteDefinition, next: SiteDefinition) {
    const [first] = next.languages;
    if (first === live.languages[0]) return [];
    const { sql } = yield* Database;
    // The version of Pakshi that is live may be from before there were menus.
    const [table] = yield* sql`SELECT 1 FROM sqlite_master WHERE name = 'pakshi_menus'`;
    if (!table) return [];
    const lacks = ({ label, to }: MenuLink) =>
      label === null ? to === null : !label[first] && Object.values(label).some(Boolean);
    return (yield* readKeptMenus).flatMap(({ name, entries }) => {
      const count = entries.flatMap((entry) => [entry, ...entry.items]).filter(lacks).length;
      if (!count || !next.menus?.[name]) return [];
      return [
        `The menu ${name} has ${count === 1 ? "1 entry" : `${count} entries`} without a text in ${first}, the new first language. Visitors see another language there until staff write one.`,
      ];
    });
  },
  Effect.catchTag("SqlError", Effect.die),
);
