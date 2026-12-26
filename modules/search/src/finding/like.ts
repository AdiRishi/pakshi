import { Database, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { among, type Asked } from "./among.ts";
import { matchMeaning, readMeaning } from "./by-meaning.ts";
import { matchWords } from "./by-words.ts";
import { rank, rankAll } from "./rank.ts";
import { inReserve, show } from "./show.ts";

/** Ten passages from all over a long talk say what it is about. */
const mostPassages = 10;
/** Two texts about the same thing still have few words in common. */
const leastShare = 0.1;

const spread = <A>(items: readonly A[], most: number) => {
  const step = Math.max(items.length / most, 1);
  return items.filter((_, index) => index % step < 1);
};

const readTexts = rowsOf(Schema.Struct({ text: Schema.String }));

/** The entries that are closest to one, without itself. */
export const like = Effect.fnUntraced(function* (
  asked: Omit<Asked, "languages"> & {
    readonly entry: { readonly [collection: string]: string };
    readonly language: string | null;
  },
) {
  const all = yield* among({
    ...asked,
    languages: asked.language === null ? null : [asked.language],
  });
  const [language] = all.languages;
  const [named, another] = Object.entries(asked.entry);
  if (!named || another)
    return yield* new Refusal({
      code: "invalid",
      message: "like needs one entry, as in like({ articles: article.id }).",
    });
  const [collection, id] = named;
  const { sql } = yield* Database;
  const own = yield* readTexts(sql`SELECT text FROM passages
    WHERE collection = ${collection} AND entry = ${id} AND language = ${language}
    ORDER BY number`);
  if (!own.length) return [];
  const text = spread(own, mostPassages)
    .map((passage) => passage.text)
    .join("\n");
  const others = { ...all, besides: [id] };
  const vector = yield* readMeaning(text, "passage");
  const byMeaning = yield* matchMeaning(vector, language, asked.limit + inReserve, others);
  const byWords = byMeaning.length ? [] : yield* matchWords(text, language, leastShare, others);
  return yield* show(rankAll([rank(byMeaning, byWords)]), asked);
});
