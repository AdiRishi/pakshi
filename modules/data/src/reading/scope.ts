import { Call, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { Accounts } from "../accounts.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import type { Scalar } from "../values/scalars.ts";
import { visible } from "./rows.ts";

/** A part of a WHERE. `values` belong to the question marks in `text`. */
export interface Condition {
  readonly text: string;
  readonly values: readonly Scalar[];
}

export interface Asked {
  readonly mine: boolean;
  readonly language: string | null;
}

/** The account of the visitor, for `mine`. */
export const signedIn = Effect.fnUntraced(function* ({ name, definition }: Collection) {
  if (!definition.owned)
    return yield* new Refusal({
      code: "invalid",
      message: `The records of ${name} belong to nobody, so there is no mine.`,
      fix: `Add owned: true to ${name}.`,
      collection: name,
    });
  const account = yield* (yield* Accounts).current;
  if (account !== null) return account;
  return yield* new Refusal({
    code: "signed_out",
    message: `Nobody is signed in, so there is no mine in ${name}.`,
    fix: "Call site.accounts.require() first.",
    collection: name,
  });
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

/** Which rows a caller may see at all. Every read of the site starts with this. */
export const scopeOf = Effect.fnUntraced(function* (collection: Collection, asked: Asked) {
  const condition = (text: string, values: readonly Scalar[]): Condition => ({ text, values });
  if (isContent(collection.definition))
    return condition("e.language = ?", [yield* chooseLanguage(asked.language)]);
  const text = visible(collection, "e");
  if (!asked.mine) return condition(text, []);
  return condition(`${text} AND e.account_id = ?`, [yield* signedIn(collection)]);
});
