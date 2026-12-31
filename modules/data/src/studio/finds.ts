import { labelOf, permissionOn } from "@repo/definition";
import { Call, type Finder, mayDo } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Collections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import { listEntries } from "./entries/list.ts";
import { isForContent, isForRecords } from "./find.ts";
import { listRecords } from "./records/list.ts";

type FinderServices =
  | Exclude<Effect.Services<ReturnType<typeof listEntries>>, Call>
  | Exclude<Effect.Services<ReturnType<typeof listRecords>>, Call>;

/** Each collection that Studio has a list of, by the texts of its entries. */
export const findCollections = Effect.gen(function* () {
  const { staff, release } = yield* Call;
  const { languages } = release.definition;
  const collections = yield* Collections.forStaff;
  const seesPeople = mayDo(staff, "people.read");
  const finderOf = (collection: Collection): Finder<FinderServices> => {
    const { name, definition } = collection;
    const place = (id: string) => ({ place: "entry", collection: name, id });
    return {
      needs: permissionOn(name, "read"),
      ...(collection.staffScope && { directory: collection.staffScope.directory }),
      label: labelOf(name, definition),
      find: Effect.fnUntraced(function* (search, limit) {
        const asked = { collection: name, search, limit, where: {}, orderBy: [], cursor: null };
        if (isForContent(collection)) {
          const { items } = yield* listEntries({ ...asked, show: "all", language: languages[0] });
          return items.map(({ id, title }) => ({ title, opens: place(id) }));
        }
        const { items } = yield* listRecords({ ...asked, show: "all" });
        return items.map(({ id, title, account }) => ({
          title,
          hint: seesPeople ? (account?.name ?? account?.email ?? null) : null,
          opens: place(id),
        }));
      }),
    };
  };
  return [...collections.values()]
    .filter((one) => one.definition.made !== "single" && (isForContent(one) || isForRecords(one)))
    .map(finderOf);
});
