import { Database, Refusal } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { valueOf } from "../conditions/sql.ts";
import { showIfOf } from "../conditions/tests.ts";
import type { DataInput, Row } from "../contract/index.ts";
import { Collections, findCollection } from "../schema/collections.ts";
import { fieldsOf, isContent, type Collection } from "../schema/layout.ts";
import { needsValue, toScalar } from "../values/scalars.ts";
import { include } from "./include.ts";
import { present } from "./present.ts";
import { columnsOf, type SavedRow } from "./rows.ts";
import { chooseLanguage, scopeOf, type Condition } from "./scope.ts";

/** Finds one by its ID or by something that no two share. `null` if there is none. */
export const get = Effect.fnUntraced(function* (input: DataInput<"data.get">) {
  const { sql } = yield* Database;
  const collection = yield* findCollection(input.collection);
  const scope = yield* scopeOf(collection, input);
  const { made } = collection.definition;
  const by: Condition =
    made === "single"
      ? { text: "e.id = ?", values: [collection.name] }
      : "id" in input.by
        ? { text: "e.id = ?", values: [input.by.id] }
        : yield* keyCondition(collection, input.by.key, input);
  const rows = yield* sql.unsafe<SavedRow>(
    `SELECT ${columnsOf(collection, "e", true)} FROM ${collection.source} e
      WHERE ${scope.text} AND ${by.text} LIMIT 1`,
    [...scope.values, ...by.values],
  );
  const shown = { withPrivate: input.withPrivate, whole: true };
  const found =
    made === "single" && !rows.length
      ? [yield* neverPublished(collection, input.language, input.withPrivate)]
      : yield* present(collection, rows, shown);
  const collections = yield* (yield* Collections).all;
  const all = yield* include(collections, collection, found, input.include, input.language);
  return all[0] ?? null;
});

/** The fields of a `unique` rule, a slug or a private link's token. */
export const keyCondition = Effect.fnUntraced(function* (
  collection: Collection,
  key: Row,
  { mine, language }: { readonly mine: boolean; readonly language: string | null },
) {
  const { name, definition, fields } = collection;
  const names = Object.keys(key);
  const same = (rule: readonly string[]) =>
    rule.length === names.length && rule.every((one) => names.includes(one));
  const rules = [
    ...(definition.unique ?? []),
    // `mine` already says whose they are.
    ...(mine
      ? (definition.unique ?? []).map((rule) => rule.filter((one) => one !== "accountId"))
      : []),
    ...[...fields.values()]
      .filter(({ field }) => field.kind === "slug" || field.kind === "privateLink")
      .map((field) => [field.name]),
  ];
  if (!names.length || !rules.some(same))
    return yield* new Refusal({
      code: "invalid",
      message: `${name} can't be found by ${names.join(" and ") || "nothing"}. ${rules.length ? `Use the ID, or ${rules.map((rule) => rule.join(" with ")).join(", or ")}.` : "Use the ID."}`,
      collection: name,
      fields: names,
    });

  const values = names.map((one) => {
    const field = fields.get(one)?.field ?? { kind: "text" };
    return toScalar(field, key[one] ?? null);
  });
  const wrong = names.find((_, index) => values[index] === undefined);
  if (wrong !== undefined)
    return yield* new Refusal({
      code: "invalid",
      message: `The key ${name}.${wrong} has the wrong kind of value.`,
      collection: name,
      fields: [wrong],
    });
  const [first] = names;
  const known = values.flatMap((value) => value ?? []);
  if (isContent(definition) && first !== undefined) {
    const inLanguage = yield* chooseLanguage(language);
    // A draft that was never published has no address there yet.
    const ofDraft = collection.isPreview
      ? `(SELECT s.id FROM ${collection.source} s WHERE s.language = ? AND ${valueOf(collection, first, "s")} = ?), `
      : "";
    // Every address that the entry ever had is there, so an old link still finds it.
    return {
      text: `e.id = coalesce(${ofDraft}(SELECT entry FROM pakshi_addresses WHERE collection = ?
        AND field = ? AND language IN ('', ?) AND slug = ?), ?)`,
      values: [
        ...(collection.isPreview ? [inLanguage, ...known] : []),
        name,
        first,
        inLanguage,
        ...known,
        ...known,
      ],
    } satisfies Condition;
  }
  return {
    text: names.map((one) => `${valueOf(collection, one, "e")} = ?`).join(" AND "),
    values: known,
  } satisfies Condition;
});

/** A single that staff haven't published has its defaults, and a required value must have one. */
const neverPublished = Effect.fnUntraced(function* (
  collection: Collection,
  asked: string | null,
  withPrivate: boolean,
) {
  const { name, definition } = collection;
  const language = yield* chooseLanguage(asked);
  const row: SavedRow = {
    id: name,
    language,
    published_at: yield* Clock.currentTimeMillis,
    languages: JSON.stringify([[language]]),
  };
  const fields = Object.entries(fieldsOf(definition));
  const missing = fields.find(
    ([field, options]) => needsValue(options) && !showIfOf(collection, field),
  )?.[0];
  if (missing !== undefined)
    return yield* new Refusal({
      code: "not_found",
      message: `Nobody has published ${name} yet, and ${missing} has no default.`,
      fix: "Publish it in Studio.",
      collection: name,
      fields: [missing],
    });
  const [found] = yield* present(collection, [row], { withPrivate, whole: true });
  return found ?? {};
});
