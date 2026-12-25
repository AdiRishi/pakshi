import { Call, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import type { Opens } from "./contract/index.ts";

/** Everything in a collection, now and later. */
export const all = "all";

/** One thing that an account may open. */
export interface Item {
  readonly collection: string;
  /** An ID, or "all". */
  readonly entry: string;
}

/** Refuses a collection that nobody can open something in. */
export const checkCollection = Effect.fnUntraced(function* (name: string) {
  const { collections } = (yield* Call).release.definition;
  const made = Object.hasOwn(collections, name) ? collections[name]?.made : undefined;
  if (made !== undefined && made !== "single") return;
  const others = Object.keys(collections).filter((other) => collections[other]?.made !== "single");
  return yield* new Refusal({
    code: "invalid",
    message: made
      ? `There is only one ${name}, so nobody needs access to it.`
      : `There is no collection "${name}" in data. There are ${others.join(", ")}.`,
  });
});

/** Lists what `opens` names. An empty list is a mistake that would otherwise open nothing. */
export const itemsOf = Effect.fnUntraced(function* (opens: Opens) {
  const lists = Object.entries(opens);
  const items: Item[] = [];
  for (const [collection, named] of lists) {
    yield* checkCollection(collection);
    const entries = Predicate.isString(named) ? [named] : [...new Set(named)];
    if (!entries.length || entries.includes(""))
      return yield* new Refusal({
        code: "invalid",
        message: `opens names nothing in ${collection}.`,
        fix: `Pass an ID, or "all".`,
        collection,
      });
    items.push(...entries.map((entry) => ({ collection, entry })));
  }
  if (items.length) return items;
  return yield* new Refusal({
    code: "invalid",
    message: "opens is empty.",
    fix: "Say what it opens, as in { courses: course.id }.",
  });
});
