import { type Database } from "@pakshi/runtime";
import { sql, type SQL } from "drizzle-orm";
import * as Effect from "effect/Effect";

import type { Shelf } from "./grants.js";
import { grants } from "./tables.js";

type TitlesQuery = { readonly ids?: readonly string[]; readonly search?: string };

/** Names what can be opened: everything on sale, and whatever somebody already has. */
export function openResources({ db, run }: Database["Service"], { goods }: Shelf["Service"]) {
  /** The first title for each thing, unless that is only its ID. */
  const named = Effect.map(Effect.all(goods), (lists) => {
    const titles = new Map<string, string>();
    for (const { resource, title } of lists.flat())
      if ((titles.get(resource) ?? resource) === resource) titles.set(resource, title);
    return titles;
  });
  const had = (among: SQL) =>
    Effect.map(
      run(db.selectDistinct({ resource: grants.resource }).from(grants).where(among)),
      (rows) => rows.map(({ resource }) => resource),
    );
  return {
    titles: Effect.fnUntraced(function* ({ ids, search = "" }: TitlesQuery) {
      const titles = yield* named;
      const text = search.trim().toLowerCase();
      return (ids ?? [...new Set([...titles.keys(), ...(yield* had(sql`1`))])])
        .map((id) => ({ id, title: titles.get(id) ?? id }))
        .filter((item) => ids || `${item.id}\n${item.title}`.toLowerCase().includes(text))
        .toSorted((a, b) => a.title.localeCompare(b.title))
        .slice(0, 50);
    }),
    /** Which of these nobody sells and nobody has. */
    unknown: Effect.fnUntraced(function* (ids: readonly string[]) {
      const titles = yield* named;
      const others = ids.filter((id) => !titles.has(id));
      if (!others.length) return [];
      const known = new Set(
        yield* had(sql`resource IN (SELECT value FROM json_each(${JSON.stringify(others)}))`),
      );
      return others.filter((id) => !known.has(id));
    }),
  };
}
export type Resources = ReturnType<typeof openResources>;
