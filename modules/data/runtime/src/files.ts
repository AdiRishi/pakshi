import type { MediaUses } from "@pakshi/media-service";
import type { Database } from "@pakshi/runtime";
import type { DataOptions } from "@repo/data-contract";
import { hasMediaFields, readableName, titleField } from "@repo/fields";
import { eq, exists, or, sql, type SQLWrapper } from "drizzle-orm";
import * as Effect from "effect/Effect";

import type { Tables } from "./tables.js";

const mostNamed = 10;

/** Records keep the files they point at, but never make one public. */
export function mediaUses(
  { db, run }: Database["Service"],
  tables: Tables,
  { collections }: DataOptions,
): MediaUses {
  const holders = [...tables.values()].flatMap((target) => {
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
      const places = yield* Effect.forEach(holders, ({ target, points }) => {
        const { collection, table, fields } = target;
        const { label = readableName(collection), internal } = collections[collection] ?? {};
        const named = target.columns.get(titleField(fields) ?? "")?.column;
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
              open: internal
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
