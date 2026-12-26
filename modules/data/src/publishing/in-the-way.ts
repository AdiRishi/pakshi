import type { Json } from "@repo/definition/wire";
import { type Stored, storedOr } from "@repo/fields";
import { Call, Database, staffRefusal, type Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { capacitiesOf } from "../capacity/rules.ts";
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
  refusal: Refusal,
) {
  const { sql } = yield* Database;
  const { all, forStaff: shown } = yield* Collections;
  const collections = yield* all;
  // The place is a rule of the site, and the names are for staff.
  const known = yield* shown;
  const named = known.get(collection.name);
  const { languages } = (yield* Call).release.definition;
  const [[language, first] = [languages[0], {}]] = values;
  const stored = withoutHidden(collection, first, language);
  const valueOf = (name: string): Json => {
    const field = collection.fields.get(name)?.field;
    return field ? storedOr(name, field, stored) : null;
  };
  const fields = refusal.fields ?? [];
  const broken = capacitiesOf(collections, collection).find(
    ({ place, rule }) =>
      rule.name === refusal.rule && [...place, ...(rule.during ?? [])].join() === fields.join(),
  );
  if (!broken || !named) return refusal;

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
  const found = yield* readTitles(
    sql.unsafe(
      `SELECT e.id, ${titleColumn(known, named, "e", languages[0])} AS title FROM ${table} e
      WHERE e.id <> ? AND ${takes("e")} ${tests.map(({ text }) => `AND ${text}`).join(" ")}
      ORDER BY e.language = ? DESC LIMIT 3`,
      [id, ...tests.map(({ bound }) => bound), languages[0]],
    ),
  );
  if (!found.length) return refusal;
  const { code, collection: name, message, says = message } = refusal;
  const read = titleReader(known, named, yield* readersClock);
  const titles = found.map(({ title }) => forStaff.said("quoted", { title: read(title) }));
  return staffRefusal(code, [says, forStaff.said("taken", { titles: { all: titles } })], {
    ...(name !== undefined && { collection: name }),
    ...(refusal.rule !== undefined && { rule: refusal.rule }),
    fields,
  });
});
