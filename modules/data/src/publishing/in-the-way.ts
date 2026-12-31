import type { Json } from "@repo/definition/wire";
import { type Stored, storedOr } from "@repo/fields";
import { Call, Database, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { fullPlace, type WriteRefusal } from "../capacity/rules.ts";
import { withoutHidden } from "../conditions/hidden.ts";
import { Collections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { readersClock, readTitles, titleColumn, titleReader } from "../titles/title.ts";

/** Adds the names of the entries that already have the place, so that staff know what to move. */
export const inTheWay = Effect.fnUntraced(function* (
  collection: Collection,
  id: string,
  values: ReadonlyMap<string, Stored>,
  refusal: WriteRefusal,
) {
  const { sql } = yield* Database;
  // The place is a rule of the site, and the names are for staff.
  const known = yield* Collections.forStaff;
  const named = known.get(collection.name);
  const broken = refusal[fullPlace];
  if (!broken || !named) return refusal;
  const { languages } = (yield* Call).release.definition;
  const [[language, first] = [languages[0], {}]] = values;
  const stored = withoutHidden(collection, first, language);
  const valueOf = (name: string): Json => {
    const field = collection.fields.get(name)?.field;
    return field ? storedOr(name, field, stored) : null;
  };
  const { rule, place, table, takes, value } = broken;
  const [starts, ends] = rule.during ?? [];
  const tests = [
    ...place.map((field) => ({ text: `${value(field, "e")} = ?`, bound: valueOf(field) })),
    ...(starts && ends
      ? [
          { text: `${value(starts, "e")} < ?`, bound: valueOf(ends) },
          { text: `${value(ends, "e")} > ?`, bound: valueOf(starts) },
        ]
      : []),
  ];
  const column = yield* titleColumn(known, named, "e", languages[0]);
  const found = yield* readTitles(
    sql.unsafe(
      `SELECT e.id, ${column.text} AS title FROM ${table} e
      WHERE e.id <> ? AND ${takes("e")} ${tests.map(({ text }) => `AND ${text}`).join(" ")}
      ORDER BY e.language = ? DESC LIMIT 3`,
      [...column.values, id, ...tests.map(({ bound }) => bound), languages[0]],
    ),
  );
  if (!found.length) return refusal;
  const { code, collection: name, message, says = message } = refusal;
  const read = titleReader(known, named, yield* readersClock);
  const titles = found.map(({ title }) => forStaff.said("quoted", { title: read(title) }));
  return staffRefusal(code, [says, forStaff.said("taken", { titles: { all: titles } })], {
    ...(name !== undefined && { collection: name }),
    ...(refusal.rule !== undefined && { rule: refusal.rule }),
    fields: refusal.fields ?? [],
  });
});
