import { foldText, labelOf } from "@repo/definition";
import { Call, Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { StaffInput } from "../contract/staff.ts";
import { draftsOf } from "../publishing/summary.ts";
import { sourceFor } from "../reading/scope.ts";
import { Collections } from "../schema/collections.ts";
import type { ShownCollection } from "../schema/layout.ts";
import { readersClock, titleColumn, titleReader } from "../titles/title.ts";
import { contentFor } from "./content-rights.ts";
import { searchFor } from "./search.ts";

const pageSize = 30;

const readFound = rowsOf(
  Schema.Struct({
    id: Schema.String,
    title: Schema.NullOr(Schema.Union([Schema.String, Schema.Finite])),
    updated_at: Schema.Int,
  }),
);

interface Found {
  readonly collection: string;
  readonly id: string;
  readonly title: string;
  readonly label: string;
  /** Whether the title has what they look for, and not only another text. */
  readonly isTitle: boolean;
  readonly updatedAt: number;
}

/**
 * The pages that somebody can lead visitors to. The ones that there is only one of come first, also
 * before anybody has written in them. A word can be in the label, or in a text in any language.
 */
export const findPages = Effect.fn("pages.find")(function* ({
  search,
  page = 0,
}: StaffInput<"pages.find">) {
  const { theirs } = yield* contentFor("read");
  const collections = yield* Collections.forStaff;
  const words = (search ?? "").split(/\s+/u).filter(Boolean);
  const has = (text: string, word: string) => foldText(text).includes(foldText(word));
  const wanted = theirs.flatMap((name) => {
    const collection = collections.get(name);
    if (collection?.definition.path === undefined) return [];
    const label = labelOf(name, collection.definition);
    const others = words.filter((word) => !has(label, word));
    return [{ collection, label, others: others.join(" ") }];
  });
  const singles = yield* Effect.filter(
    wanted.filter(({ collection }) => collection.definition.made === "single"),
    ({ collection, others }) =>
      others
        ? Effect.map(findIn(collection, others, 1), (found) => found.length > 0)
        : Effect.succeed(true),
  );
  const most = (page + 1) * pageSize - singles.length + 1;
  const entries = yield* Effect.forEach(
    wanted.filter(({ collection }) => collection.definition.made === "content"),
    ({ collection, label, others }) =>
      Effect.map(findIn(collection, others, Math.max(most, 0)), (found) =>
        found.map((one): Found => ({
          ...one,
          collection: collection.name,
          label,
          isTitle: words.every((word) => has(one.title, word)),
        })),
      ),
  );
  const sorted = entries
    .flat()
    .toSorted(
      (one, other) =>
        Number(other.isTitle) - Number(one.isTitle) || other.updatedAt - one.updatedAt,
    )
    .map(({ collection, id, title, label }) => ({ collection, id, title: title || label, label }));
  const all = [
    ...singles.map(({ collection: { name }, label }) => ({
      collection: name,
      id: name,
      title: label,
      label,
    })),
    ...sorted,
  ];
  return {
    items: all.slice(page * pageSize, (page + 1) * pageSize),
    hasMore: all.length > (page + 1) * pageSize,
  };
});

/** Those of one collection with these words, by the title in the language that has them. */
const findIn = Effect.fnUntraced(function* (
  collection: ShownCollection,
  search: string,
  most: number,
) {
  const { sql } = yield* Database;
  const { languages } = (yield* Call).release.definition;
  const collections = yield* Collections.forStaff;
  const read = titleReader(collections, collection, yield* readersClock);
  const inEach = yield* Effect.forEach(
    languages,
    Effect.fnUntraced(function* (language) {
      const drafts = draftsOf(collection, language);
      const found = yield* searchFor(collections, drafts, language, search);
      const title = yield* titleColumn(collections, drafts, "e", language);
      const folded = yield* titleColumn(collections, drafts, "e", language, true);
      // The ones with the words in the title first, or a page could end before it comes to them.
      return yield* readFound(
        sql.unsafe(
          `SELECT e.id, ${title.text} AS title, e.updated_at FROM ${sourceFor(drafts, found)} e WHERE ${found.text}
          ORDER BY instr(coalesce(${folded.text}, ''), ?) > 0 DESC, e.updated_at DESC LIMIT ?`,
          [...title.values, ...found.values, ...folded.values, foldText(search), most],
        ),
      );
    }),
  );
  const byId = new Map<string, { id: string; title: string; updatedAt: number }>();
  for (const { id, title, updated_at } of inEach.flat())
    if (!byId.has(id)) byId.set(id, { id, title: read(title), updatedAt: updated_at });
  return [...byId.values()];
});
