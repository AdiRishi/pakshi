import type { Json } from "@repo/definition";
import { Call, Database, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { capacitiesOf } from "../capacity/rules.ts";
import { withoutHidden } from "../conditions/hidden.ts";
import { valueOf } from "../conditions/sql.ts";
import { Collections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import { storedOr } from "../values/decode.ts";
import type { Stored } from "../values/encode.ts";

/** Adds the names of the entries that already have the place, so that staff know what to move. */
export const inTheWay = Effect.fnUntraced(function* (
  collection: Collection,
  id: string,
  values: ReadonlyMap<string, Stored>,
  refusal: Refusal,
) {
  const { sql } = yield* Database;
  const collections = yield* (yield* Collections).all;
  const { languages } = (yield* Call).release.definition;
  const [first] = values.values();
  const stored = withoutHidden(collection, first ?? {});
  const read = (name: string): Json => {
    const field = collection.fields.get(name)?.field;
    return field ? storedOr(name, field, stored) : null;
  };
  const title = [...collection.fields.values()].find(({ field }) => field.kind === "text")?.name;
  const fields = refusal.fields ?? [];
  const broken = capacitiesOf(collections, collection).find(
    ({ place, rule }) => [...place, ...(rule.during ?? [])].join() === fields.join(),
  );
  if (title === undefined || !broken) return refusal;

  const { rule, place, table, takes, value } = broken;
  const [starts, ends] = rule.during ?? [];
  const tests = [
    ...place.map((field) => ({ text: `${value(field, "e")} = ?`, bound: read(field) })),
    ...(starts && ends
      ? [
          { text: `${value(starts, "e")} < ?`, bound: read(ends) },
          { text: `${value(ends, "e")} > ?`, bound: read(starts) },
        ]
      : []),
  ];
  const found = yield* sql.unsafe<{ title: string | null }>(
    `SELECT ${valueOf(collection, title, "e")} AS title FROM ${table} e
      WHERE e.id <> ? AND ${takes("e")} ${tests.map(({ text }) => `AND ${text}`).join(" ")}
      ORDER BY e.language = ? DESC LIMIT 3`,
    [id, ...tests.map(({ bound }) => bound), languages[0]],
  );
  if (!found.length) return refusal;
  const { code, collection: name } = refusal;
  return new Refusal({
    code,
    ...(name === undefined ? undefined : { collection: name }),
    fields,
    message: `${refusal.message} It is taken by ${found.map((entry) => `"${entry.title ?? ""}"`).join(", ")}.`,
  });
});
