import { CurrentAccount } from "@repo/accounts";
import type { Scalar } from "@repo/fields";
import { Call, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { valueOf } from "../conditions/sql.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import { literal } from "../schema/text.ts";
import { visible } from "./rows.ts";

/** A part of a WHERE. `values` belong to the question marks in `text`. */
export interface Condition {
  readonly text: string;
  readonly values: readonly Scalar[];
  readonly byRow?: boolean;
}

export const sourceFor = (collection: Collection, condition: Condition) =>
  condition.byRow && collection.byRow ? collection.byRow : collection.source;

/** Whether somebody asks for themselves. The business and staff reach the records of everybody. */
export const asksForThemselves = Effect.map(Call, ({ actor }) => actor === "visitor");

/** Whether a visitor also reads entries that aren't theirs to open. */
export const isForEverybody = ({ definition, latest }: Collection) =>
  isContent(definition) || latest !== undefined;

/** Nobody owns these, so only the business can say who may see or change one. */
const notTheirs = ({ name }: Collection, does: "reaches" | "writes") =>
  new Refusal({
    code: "invalid",
    message: `${name} has no owner, so only the business ${does} its records.`,
    fix: `Use site.system.data.${name}, and return only what this visitor may see. If each record belongs to the visitor who made it, add owned: true to ${name}.`,
    collection: name,
  });

/** The account whose records somebody writes. `null` for the business, which writes those of anybody. */
export const ownerToWrite = Effect.fnUntraced(function* (collection: Collection) {
  if (!(yield* asksForThemselves)) return null;
  if (!collection.definition.owned) return yield* notTheirs(collection, "writes");
  return yield* (yield* CurrentAccount).require;
});

/** No account has this ID, so nothing belongs to it. */
const nobody = "";

/**
 * Who names records and files in what they write. They may name the files that are their own and the
 * records that they may read, so nobody reaches what somebody else has by pointing at it. `null` for
 * the business, which names anybody's. Ask it only where the values come from whoever asks.
 */
export const namesOnlyOf = Effect.gen(function* () {
  if (!(yield* Call).visitor) return null;
  return (yield* (yield* CurrentAccount).id) ?? nobody;
});

/** What says whose a record is: its owner, and each person whom `readers` names. As SQL. */
export const readersOf = (collection: Collection, table: string): readonly string[] => [
  ...(collection.definition.owned ? [`${table}.account_id`] : []),
  ...(collection.definition.readers ?? []).map((name) => valueOf(collection, name, table)),
];

/**
 * Which records of a collection somebody may read. Content is for everybody, and so is what staff have
 * approved. Of the rest, a visitor gets their own and those that name them in `readers`, and none as
 * long as they aren't signed in.
 */
export const readableTo = Effect.fnUntraced(function* (collection: Collection, table: string) {
  const { definition } = collection;
  const all: Condition = { text: "1", values: [] };
  if (isContent(definition) || collection.latest || !(yield* asksForThemselves)) return all;
  const people = readersOf(collection, table);
  if (!people.length) return yield* notTheirs(collection, "reaches");
  const account = yield* (yield* CurrentAccount).id;
  if (account === null) return { ...all, text: "0" };
  return {
    text: `(${people.map((value) => `${value} = ?`).join(" OR ")})`,
    values: people.map(() => account),
  } satisfies Condition;
});

/** The language to read, which is the first one of the site unless somebody asks for another. */
export const chooseLanguage = Effect.fnUntraced(function* (asked: string | null) {
  const { languages } = (yield* Call).release.definition;
  const language = asked ?? languages[0];
  if (languages.includes(language)) return language;
  return yield* new Refusal({
    code: "invalid",
    message: `The site has no language "${language}". It has ${languages.join(", ")}.`,
  });
});

/** In which language somebody reads. */
export interface InLanguage {
  readonly language: string | null;
  /** Whether they also want what isn't published in it, in another one that it has. */
  readonly fallback?: boolean | undefined;
}

/** The languages in which an entry may come, the most wanted first. */
export const languagesFor = Effect.fnUntraced(function* ({ language, fallback }: InLanguage) {
  const first = yield* chooseLanguage(language);
  const { languages } = (yield* Call).release.definition;
  const others = fallback ? languages.filter((one) => one !== first) : [];
  return [first, ...others] as const;
});

/** What nobody learns of a record that everybody reads. */
export const ofTheOwner = ["accountId", "paymentId"];

/**
 * Of records that staff approve, everybody reads what they have approved, and a visitor can't look for
 * the records of somebody there. The latest versions are for their owner and the business.
 */
const versionOf = Effect.fnUntraced(function* (collection: Collection, isLatest: boolean) {
  const { name, approved } = collection;
  if (isLatest && !approved)
    return yield* new Refusal({
      code: "invalid",
      message: `${name} has only one version of each record, because nobody approves them.`,
      fix: `Read it without .latest, or add moderated: true to ${name}.`,
      collection: name,
    });
  if (isLatest || !approved) return collection;
  const isForThemselves = yield* asksForThemselves;
  const system = [...approved.system].filter(
    ([one]) => !isForThemselves || !ofTheOwner.includes(one),
  );
  return { ...approved, system: new Map(system), latest: collection } satisfies Collection;
});

/**
 * What a read sees of a collection. Every read of the site opens it here, and so it does with what the
 * references point at.
 *
 * Records come as staff approved them, or in their latest version with `isLatest`. That is never
 * passed on to what they point at.
 *
 * Content comes as a page in this language sees it: each entry once, in the first language that it has.
 * Each language is a query of its own, because SQLite then merges what an index has for each. With one
 * condition for all of them, it would read the whole collection for a page of 20.
 */
export const seenIn = Effect.fnUntraced(function* (
  collection: Collection,
  asked: InLanguage,
  isLatest = false,
) {
  const version = yield* versionOf(collection, isLatest);
  if (!isContent(collection.definition)) return version;
  const { source: everyLanguage } = collection;
  const languages = yield* languagesFor(asked);
  const from = (hint: string) => {
    const parts = languages.map((language, index, all) => {
      const before = all.slice(0, index).map(literal).join(", ");
      const isFirst = `NOT EXISTS (SELECT 1 FROM ${everyLanguage} b
      WHERE b.id = o.id AND b.language IN (${before}))`;
      return `SELECT ${collection.isPreview ? "" : "o.rowid AS row,"} o.* FROM ${everyLanguage} o${hint}
      WHERE o.language = ${literal(language)}${before && ` AND ${isFirst}`}`;
    });
    return `(${parts.join(" UNION ALL ")})`;
  };
  return {
    ...collection,
    source: from(""),
    byRow: from(" NOT INDEXED"),
    everyLanguage,
    readIn: languages[0],
  };
});

/** Which rows somebody may see at all. Every read of the site starts with this. */
export const scopeOf = Effect.fnUntraced(function* (collection: Collection) {
  // Everybody may see what is published.
  if (isContent(collection.definition)) return { text: "1", values: [] } satisfies Condition;
  const { text, values } = yield* readableTo(collection, "e");
  return { text: `${visible(collection, "e")} AND ${text}`, values } satisfies Condition;
});
