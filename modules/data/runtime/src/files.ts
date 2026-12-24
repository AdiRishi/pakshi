import type { MediaUses } from "@pakshi/media-service";
import type { Database } from "@pakshi/runtime";
import type { DataOptions } from "@repo/data-contract";
import { hasMediaFields, readableName, titleField } from "@repo/fields";
import { eq, exists, or, sql, type SQLWrapper } from "drizzle-orm";
import * as Effect from "effect/Effect";

import { openStored, type Tables } from "./tables.js";

const mostNamed = 10;

/** Finds the collections with files, and the condition for a record that points at one. */
const holdersIn = (tables: Tables) =>
  [...tables.values()].flatMap((target) => {
    const columns = [...target.columns].flatMap(([name, { field, column }]) =>
      hasMediaFields({ [name]: field }) ? [{ field, column }] : [],
    );
    /** A group is JSON, so this looks for the ID anywhere in it. */
    const points = (file: SQLWrapper) =>
      or(
        ...columns.map(({ field, column }) =>
          field.type === "media" ? eq(column, file) : sql`instr(${column}, ${file}) > 0`,
        ),
      );
    return columns.length ? [{ target, points }] : [];
  });

/** Records keep the files they point at, but never make one public. */
export function mediaUses(
  database: Database["Service"],
  tables: Tables,
  { collections }: DataOptions,
): MediaUses {
  const { db, run } = database;
  const holders = holdersIn(tables);

  return {
    needed: (file) =>
      sql`(${
        or(
          ...holders.map(({ target: { table }, points }) =>
            exists(
              db
                .select({ found: sql`1` })
                .from(table)
                .where(points(file)),
            ),
          ),
        ) ?? sql`0`
      })`,
    find: Effect.fnUntraced(function* (id) {
      // A rollback can hide a field, and a later release needs its files again.
      const everywhere = holdersIn(yield* openStored(database));
      const places = yield* Effect.forEach(everywhere, ({ target, points }) => {
        const { collection, table } = target;
        const definition = collections[collection];
        const label = definition?.label ?? readableName(collection);
        const { fields, columns } = tables.get(collection) ?? target;
        const named = columns.get(titleField(fields) ?? "")?.column;
        const query = db
          .select({ id: table.id, title: sql<string | null>`${named ?? null}` })
          .from(table)
          .where(points(sql`${id}`))
          .limit(mostNamed);
        return Effect.map(run(query), (rows) =>
          rows.map((row) => {
            const where = JSON.stringify({ id: { is: row.id } });
            return {
              label,
              title: String(row.title ?? row.id),
              open:
                !definition || definition.internal
                  ? ""
                  : `/pages/data/${collection}?${new URLSearchParams({ where }).toString()}`,
            };
          }),
        );
      });
      return places.flat();
    }),
  };
}
