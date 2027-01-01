import type { InputOf } from "@repo/module/contract";
import { Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { search } from "../contract/index.ts";
import type { NewPassage } from "../indexing/passages.ts";
import { currentPassages } from "../indexing/update.ts";
import { among, type Asked, type Among } from "./among.ts";
import { discover } from "./find.ts";

/** Sample across a long recording without sending private text as a query. */
function sampleText(visible: readonly NewPassage[]) {
  if (!visible.length) return "";
  const step = Math.max(visible.length / 10, 1);
  const sample = visible.filter((_, index) => index % step < 1);
  const characters = Math.floor(1000 / sample.length) - 1;
  return sample.map((passage) => passage.text.slice(0, characters)).join("\n");
}

const sourceText = Effect.fnUntraced(function* (
  collection: string,
  id: string,
  language: string,
  scope: Among,
) {
  const passages = yield* currentPassages(
    collection,
    [id],
    language,
    scope.fields[collection] ?? {},
  );
  const visible = [...passages.values()].filter((passage) => !passage.private);
  return {
    local: sampleText(visible.filter((p) => p.indexing !== "semantic")),
    meaning: sampleText(visible.filter((p) => p.indexing !== "fullText")),
  };
});

export const like = Effect.fnUntraced(function* (asked: InputOf<typeof search, "like">) {
  const query: Asked = {
    ...asked,
    languages: asked.language === null ? null : [asked.language],
  };
  const all = yield* among(query);
  const [language] = all.languages;
  const [named, another] = Object.entries(asked.entry);
  if (!named || another)
    return yield* new Refusal({
      code: "invalid",
      message: 'like needs one entry, as in like({ articles: article.id }, { mode: "fullText" }).',
    });
  const [collection, id] = named;
  const source = sourceText(collection, id, language, all);
  const text = yield* source;
  const related = yield* discover(query, { ...all, besides: [id] }, text);
  const now = yield* source;
  return now.local === text.local && now.meaning === text.meaning ? related : [];
});
