import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";

import { type PassageToSave, savedAtOnce } from "../meaning/meaning.ts";
import { openIndex } from "./search-index.ts";

const passagesAtOnce = 640;
/** Vectorize refuses more than about ten at a time. Each can save some passages and remove some. */
const writesAtOnce = 4;

type Unlearned = { readonly number: number; readonly id: string } & (
  | PassageToSave
  | { readonly text: null }
);

/** `false` if another job was faster with some of them. */
const learnSome = Effect.fnUntraced(function* (some: readonly Unlearned[]) {
  const { passages, meaning } = yield* openIndex;
  const { sql } = passages;
  const there = some.filter((passage) => passage.text !== null);
  const gone = some.filter(({ text }) => text === null);
  if (there.length) yield* meaning.save(there);
  if (gone.length) yield* meaning.remove(gone.map(({ id }) => id));
  const done = yield* sql`DELETE FROM unlearned WHERE number IN
    (SELECT value FROM json_each(${JSON.stringify(some.map(({ number }) => number))}))
    RETURNING number`;
  return done.length === some.length;
});

/** Lists all passages again if Vectorize has lost them, such as after somebody deleted its index. */
const checkMeaning = Effect.gen(function* () {
  const { passages, meaning } = yield* openIndex;
  const { sql } = passages;
  const [oldest] = yield* sql<{ id: string }>`SELECT id FROM passages ORDER BY number LIMIT 1`;
  if (!oldest || (yield* meaning.has(oldest.id))) return false;
  yield* sql`INSERT OR REPLACE INTO unlearned (id) SELECT id FROM passages`;
  return true;
});

/** Tells Vectorize which passages came and went, the newest first. `true` if there are more. */
export const learn = Effect.fn("search.learn")(function* () {
  const { sql } = (yield* openIndex).passages;
  const unlearned = yield* sql<Unlearned>`SELECT u.number, u.id, p.collection, p.entry, p.language,
      coalesce(p.title || char(10), '') || p.text AS text
    FROM unlearned u LEFT JOIN passages p USING (id)
    ORDER BY u.number DESC LIMIT ${passagesAtOnce}`;
  if (!unlearned.length) return yield* checkMeaning;
  const wasFirst = yield* Effect.forEach(Arr.chunksOf(unlearned, savedAtOnce), learnSome, {
    concurrency: writesAtOnce,
  });
  return unlearned.length === passagesAtOnce && wasFirst.every(Boolean);
});
