import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { savedAtOnce } from "../meaning/meaning.ts";
import { SearchIndex } from "./search-index.ts";

const Waiting = { number: Schema.Int, id: Schema.String };
const Unlearned = Schema.Union([
  Schema.Struct({
    ...Waiting,
    collection: Schema.String,
    entry: Schema.String,
    language: Schema.String,
    text: Schema.String,
  }),
  // The passage is gone.
  Schema.Struct({ ...Waiting, text: Schema.Null }),
]);
const readUnlearned = rowsOf(Unlearned);
const readIds = rowsOf(Schema.Struct({ id: Schema.String }));

/** Lists all passages again if Vectorize has lost them, such as after somebody deleted its index. */
const checkMeaning = Effect.gen(function* () {
  const { meaning } = yield* SearchIndex;
  const { sql } = yield* Database;
  const [oldest] = yield* readIds(sql`SELECT id FROM passages ORDER BY number LIMIT 1`);
  if (!oldest || (yield* meaning.has(oldest.id))) return false;
  yield* sql`INSERT OR REPLACE INTO unlearned (id) SELECT id FROM passages`;
  return true;
});

/** Tells Vectorize which passages came and went, the newest first. `true` if there are more. */
export const learn = Effect.fn("search.learn")(function* () {
  const { meaning } = yield* SearchIndex;
  const { sql } = yield* Database;
  const unlearned =
    yield* readUnlearned(sql`SELECT u.number, u.id, p.collection, p.entry, p.language,
      coalesce(p.title || char(10), '') || p.text AS text
    FROM unlearned u LEFT JOIN passages p USING (id)
    ORDER BY u.number DESC LIMIT ${savedAtOnce}`);
  if (!unlearned.length) return yield* checkMeaning;
  const there = unlearned.filter((passage) => passage.text !== null);
  const gone = unlearned.filter(({ text }) => text === null);
  // Vectorize refuses more than about ten writes at a time, and takes them one after the other. So
  // this is one large write.
  if (there.length) yield* meaning.save(there);
  if (gone.length) yield* meaning.remove(gone.map(({ id }) => id));
  const done = yield* sql`DELETE FROM unlearned WHERE number IN
    (SELECT value FROM json_each(${JSON.stringify(unlearned.map(({ number }) => number))}))
    RETURNING number`;
  // Another job was faster with some of them, and goes on.
  return unlearned.length === savedAtOnce && done.length === unlearned.length;
});
