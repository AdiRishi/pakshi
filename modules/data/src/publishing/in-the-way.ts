import type { Json } from "@repo/definition";
import { type Stored, storedOr } from "@repo/fields";
import { Call, Database, staffRefusal, type Refusal, type TextLanguage } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { capacitiesOf } from "../capacity/rules.ts";
import { withoutHidden } from "../conditions/hidden.ts";
import { valueOf } from "../conditions/sql.ts";
import { Collections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";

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
  const [[language, first] = [languages[0], {}]] = values;
  const stored = withoutHidden(collection, first, language);
  const read = (name: string): Json => {
    const field = collection.fields.get(name)?.field;
    return field ? storedOr(name, field, stored) : null;
  };
  const title = [...collection.fields.values()].find(({ field }) => field.kind === "text")?.name;
  const fields = refusal.fields ?? [];
  const broken = capacitiesOf(collections, collection).find(
    ({ place, rule }) =>
      rule.name === refusal.rule && [...place, ...(rule.during ?? [])].join() === fields.join(),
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
  const { code, collection: name, message, words = { en: message, fr: message } } = refusal;
  const taken = (language: TextLanguage, quote: (title: string) => string) =>
    new Intl.ListFormat(language).format(found.map((entry) => quote(entry.title ?? "")));
  return staffRefusal(
    code,
    {
      en: `${words.en} It is taken by ${taken("en", (one) => `"${one}"`)}.`,
      fr: `${words.fr} La place est prise par ${taken("fr", (one) => `« ${one} »`)}.`,
    },
    {
      ...(name !== undefined && { collection: name }),
      ...(refusal.rule !== undefined && { rule: refusal.rule }),
      fields,
    },
  );
});
