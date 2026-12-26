import { CurrentAccount } from "@repo/accounts";
import type { Scalar } from "@repo/fields";
import { Call, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { valueOf } from "../conditions/sql.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import { visible } from "./rows.ts";

/** A part of a WHERE. `values` belong to the question marks in `text`. */
export interface Condition {
  readonly text: string;
  readonly values: readonly Scalar[];
}

/** Whether somebody asks for themselves. The business and staff reach the records of everybody. */
export const asksForThemselves = Effect.map(Call, ({ actor }) => actor === "visitor");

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
 * Which records of a collection somebody may read. Content is for everybody. Of the rest, a visitor
 * gets their own and those that name them in `readers`, and none as long as they aren't signed in.
 */
export const readableTo = Effect.fnUntraced(function* (collection: Collection, table: string) {
  const { definition } = collection;
  const all: Condition = { text: "1", values: [] };
  if (isContent(definition) || !(yield* asksForThemselves)) return all;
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

/** Which rows somebody may see at all. Every read of the site starts with this. */
export const scopeOf = Effect.fnUntraced(function* (
  collection: Collection,
  { language }: { readonly language: string | null },
) {
  if (isContent(collection.definition))
    return {
      text: "e.language = ?",
      values: [yield* chooseLanguage(language)],
    } satisfies Condition;
  const { text, values } = yield* readableTo(collection, "e");
  return { text: `${visible(collection, "e")} AND ${text}`, values } satisfies Condition;
});
