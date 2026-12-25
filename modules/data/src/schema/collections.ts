import type { SiteDefinition } from "@repo/definition";
import { Call, Database, Refusal } from "@repo/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { SqlError } from "effect/sql/SqlError";

import { openCollection, type Collection } from "./layout.ts";

export type SiteCollections = ReadonlyMap<string, Collection>;

/** Where the values are whose fields have a column type. The rest are always in `more`. */
export const readPlaces = Effect.gen(function* () {
  const { sql } = yield* Database;
  const rows = yield* sql<{ table_name: string; key: string; place: "column" | "more" }>`
    SELECT table_name, key, place FROM pakshi_columns`;
  return new Map(rows.map((row) => [`${row.table_name} ${row.key}`, row.place]));
});

export const openCollections = (
  { collections }: SiteDefinition,
  placeOf: Parameters<typeof openCollection>[2],
): SiteCollections =>
  new Map(
    Object.entries(collections).map(([name, definition]) => [
      name,
      openCollection(name, definition, placeOf),
    ]),
  );

/** The collections of the release that the caller sees. */
export class Collections extends Context.Service<
  Collections,
  { readonly all: Effect.Effect<SiteCollections, SqlError, Call> }
>()("@repo/data/Collections") {
  static readonly layer = Layer.effect(
    Collections,
    Effect.gen(function* () {
      const database = yield* Database;
      // A release never changes, and its values stay where they are while it is stored.
      const known = new Map<number, SiteCollections>();
      return Collections.of({
        all: Effect.gen(function* () {
          const { release } = yield* Call;
          const opened = known.get(release.number);
          if (opened) return opened;
          const places = yield* readPlaces;
          const collections = openCollections(release.definition, (table, key) => {
            const place = places.get(`${table} ${key}`);
            if (!place) throw new Error(`Release ${release.number} was never prepared: ${key}`);
            return place;
          });
          known.set(release.number, collections);
          return collections;
        }).pipe(Effect.provideService(Database, database)),
      });
    }),
  );
}

export const findCollection = Effect.fnUntraced(function* (name: string) {
  const all = yield* (yield* Collections).all;
  const collection = all.get(name);
  if (collection) return collection;
  return yield* new Refusal({
    code: "invalid",
    message: `There is no collection "${name}". The site has ${[...all.keys()].join(", ")}.`,
  });
});
