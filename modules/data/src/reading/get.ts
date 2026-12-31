import { toScalar } from "@repo/fields";
import { Database, Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { valueOf } from "../conditions/sql.ts";
import type { DataInput, Row } from "../contract/index.ts";
import { ambiguousKey } from "../refusals.ts";
import { Collections, findCollection } from "../schema/collections.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import { withoutOwners } from "./approved.ts";
import { currenciesFor } from "./currencies.ts";
import { filterFor } from "./filter.ts";
import { include } from "./include.ts";
import { rightsTo } from "./opened.ts";
import { present } from "./present.ts";
import { columnsOf, parseMore, readSaved, type SavedRow } from "./rows.ts";
import {
  asksForThemselves,
  type Condition,
  type InLanguage,
  languagesFor,
  namesOnlyOf,
  scopeOf,
  seenIn,
} from "./scope.ts";
import { readSelect } from "./select.ts";
import { unfinishedGroups, unknownIn, withoutWords } from "./singles.ts";

/** Finds one by its ID or by something that no two share. `null` if there is none. */
export const get = Effect.fnUntraced(function* (input: DataInput<"data.get">) {
  const { sql } = yield* Database;
  const found = yield* findCollection(input.collection);
  // The link is the key to the record as its owner has it.
  const isByLink = "key" in input.by && isPrivateLink(found, input.by.key);
  const isLatest = input.latest || (isByLink && found.approved !== undefined);
  const collection = yield* seenIn(found, input, isLatest);
  const { needs, pick } = yield* readSelect(collection, input);
  const scope = yield* scopeOf(collection, isByLink);
  const by: Condition =
    "id" in input.by
      ? { text: "e.id = ?", values: [input.by.id] }
      : yield* keyCondition(collection, input.by.key, input);
  const single =
    collection.definition.made === "single" ? yield* readSingle(collection, input) : undefined;
  const rows = single
    ? [single.row]
    : yield* readSaved(
        sql.unsafe(
          `SELECT ${columnsOf(collection, "e", true, needs)} FROM ${collection.source} e
            WHERE ${scope.text} AND ${by.text} LIMIT 2`,
          [...scope.values, ...by.values],
        ),
      );
  if ("key" in input.by && rows.length > 1)
    return yield* ambiguousKey(collection.name, Object.keys(input.by.key));
  const { withPrivate } = input;
  const currencies = yield* currenciesFor(input.currency);
  const shown = yield* present(collection, rows, {
    withPrivate,
    ...(yield* rightsTo(collection, rows, { withPrivate })),
    whole: true,
    needs,
    currencies,
  });
  const collections = yield* Collections.all;
  const written = single
    ? shown.map((row): Row => ({
        ...row,
        ...Object.fromEntries(single.gaps.map((name) => [name, null])),
      }))
    : shown;
  const asked = { ...input, currencies };
  const all = yield* include(collections, collection, written, input.include, asked);
  const [one] = yield* withoutOwners(collection, all);
  return one ? pick(one) : null;
});

const isPrivateLink = ({ fields }: Collection, key: Row) => {
  const [name, ...others] = Object.keys(key);
  return !others.length && fields.get(name ?? "")?.field.kind === "privateLink";
};

/** The fields of a `unique` rule, a slug or a private link's token. */
export const keyCondition = Effect.fnUntraced(function* (
  collection: Collection,
  key: Row,
  asked: InLanguage,
) {
  const { name, definition, fields } = collection;
  const names = Object.keys(key);
  const same = (rule: readonly string[]) =>
    rule.length === names.length && rule.every((one) => names.includes(one));
  const isForThemselves = yield* asksForThemselves;
  // Everybody's are there, so what each account has once finds none of them.
  const unique = (definition.unique ?? []).filter(
    (rule) =>
      !(isForThemselves && collection.latest && rule.includes("accountId")) &&
      rule.every((name) => fields.has(name) || collection.system.has(name)),
  );
  const withoutOwner = (rule: readonly string[]) => rule.filter((one) => one !== "accountId");
  const rules = [
    // A visitor finds their own by such a rule, so they don't name an account.
    ...unique.map(isForThemselves ? withoutOwner : (rule) => rule),
    ...[...fields.values()]
      .filter(({ field }) => field.kind === "slug" || field.kind === "privateLink")
      .map((field) => [field.name]),
  ];
  // That can leave nothing of a rule: each account has one record, and `{}` finds the visitor's.
  if (!rules.some(same)) {
    const others = rules.filter((rule) => rule.length).map((rule) => rule.join(" with "));
    return yield* new Refusal({
      code: "invalid",
      message: `${name} can't be found by ${names.join(" and ") || "nothing"}. Use ${["the ID", ...others].join(", or ")}.`,
      collection: name,
      fields: names,
    });
  }

  const values = names.map((one) => {
    const field = fields.get(one)?.field ?? { kind: "text" };
    return toScalar(field, key[one] ?? null, collection.mainLanguage);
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
    const languages = yield* languagesFor(asked);
    // A draft that was never published has no address there yet.
    const ofDraft = collection.isPreview
      ? `(SELECT s.id FROM json_each(?) l CROSS JOIN ${collection.everyLanguage} s
          ON s.language = l.value AND ${valueOf(collection, first, "s")} = ?
          ORDER BY l.key LIMIT 1), `
      : "";
    // Every address that the entry ever had is there, so an old link still finds it. A slug that all
    // languages share has none.
    return {
      text: `e.id = coalesce(${ofDraft}(SELECT a.entry FROM json_each(?) l
        CROSS JOIN pakshi_addresses a ON a.collection = ? AND a.key = ? AND a.language = l.value
          AND a.slug = ? ORDER BY l.key LIMIT 1), ?)`,
      values: [
        ...(collection.isPreview ? [JSON.stringify(languages), ...known] : []),
        JSON.stringify(["", ...languages]),
        name,
        collection.fields.get(first)?.key ?? "",
        ...known,
        ...known,
      ],
    } satisfies Condition;
  }
  // Somebody can also read the records of others, which can have the same values.
  const isOwn =
    isForThemselves &&
    unique.some((rule) => rule.includes("accountId") && same(withoutOwner(rule)));
  const filter = names.some((one) => fields.get(one)?.field.kind === "reference")
    ? yield* filterFor(collection, key, "e")
    : {
        text: names.map((one) => `${valueOf(collection, one, "e")} = ?`).join(" AND "),
        values: known,
      };
  if (!isOwn) return filter;
  return {
    text: filter.text ? `${filter.text} AND e.account_id = ?` : "e.account_id = ?",
    values: [...filter.values, (yield* namesOnlyOf) ?? ""],
  } satisfies Condition;
});

/**
 * The only entry of a single, which exists in every language. Where staff haven't published it, a
 * translated field has its default, and the others have what is published in another language. What
 * has neither is `null` until then, also a field that staff must fill in. `gaps` names the groups in
 * which something is missing.
 */
const readSingle = Effect.fnUntraced(function* (collection: Collection, asked: InLanguage) {
  const { sql } = yield* Database;
  const { name } = collection;
  const languages = yield* languagesFor({ ...asked, fallback: true });
  const [language] = languages;
  const [row] = yield* readSaved(
    sql.unsafe(
      `SELECT ${columnsOf(collection, "e", true)} FROM json_each(?) l
      CROSS JOIN ${collection.everyLanguage} e ON e.id = ? AND e.language = l.value
      ORDER BY l.key LIMIT 1`,
      [JSON.stringify(languages), name],
    ),
  );
  if (row && (asked.fallback || row.language === language)) return { row, gaps: [] };

  const keys = new Set(unknownIn(collection, row !== undefined).map(({ key }) => key));
  const elsewhere = Object.entries(parseMore(row?.more ?? "{}")).filter(([key]) => !keys.has(key));
  const more = withoutWords(collection, Object.fromEntries(elsewhere), language);
  const unwritten: SavedRow = {
    published_at: yield* Clock.currentTimeMillis,
    languages: JSON.stringify([[language]]),
    ...row,
    ...Object.fromEntries([...keys].map((key) => [key, null])),
    id: name,
    language,
    seo: "{}",
    more: JSON.stringify(more),
  };
  return { row: unwritten, gaps: unfinishedGroups(collection, more) };
});
