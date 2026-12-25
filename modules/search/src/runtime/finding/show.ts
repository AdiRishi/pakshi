import { Published } from "@repo/data";
import { Call } from "@repo/runtime";
import * as Effect from "effect/Effect";

import type { Found } from "../../contract/index.ts";
import type { Passage } from "../index/passages.ts";
import type { Among } from "./among.ts";

/** An entry can have been withdrawn a moment ago, and then another one takes its place. */
export const inReserve = 5;

const withoutSpaces = (text: string) => text.replaceAll(/\s+/gu, "");

/**
 * Shows each entry as it is now, with its best passage that it still says. The index can be behind,
 * and it never decides what a visitor may read.
 */
export const show = Effect.fnUntraced(function* (
  ranked: readonly Passage[],
  { language }: Among,
  limit: number,
) {
  const { search = {}, collections } = (yield* Call).release.definition;
  const { read, texts } = yield* Published;
  const nameOf = (collection: string, entry: string) => `${collection}/${entry}`;
  const candidates = new Map(
    [...Map.groupBy(ranked, ({ collection, entry }) => nameOf(collection, entry))].slice(
      0,
      limit + inReserve,
    ),
  );

  const found = yield* Effect.forEach(
    Map.groupBy([...candidates.values()].flat(), ({ collection }) => collection),
    Effect.fnUntraced(function* ([collection, passages]) {
      const ids = [...new Set(passages.map(({ entry }) => entry))];
      const fields = search[collection] ?? [];
      const [entries, now] = yield* Effect.all(
        [
          read(collection, ids, language),
          texts(collection, ids, { fields, languages: [language] }),
        ],
        { concurrency: 2 },
      );
      return now.flatMap(({ id, fields: said }): readonly (readonly [string, Found])[] => {
        const name = nameOf(collection, id);
        const entry = entries.get(id);
        const words = new Map(
          said.map(({ field, lines }) => [
            field,
            withoutSpaces(lines.map(({ text }) => text).join("")),
          ]),
        );
        const best = candidates
          .get(name)
          ?.find(({ field, text }) => words.get(field)?.includes(withoutSpaces(text)));
        if (!entry || !best) return [];
        const { field, at, text } = best;
        const definition = collections[collection]?.fields[field];
        const isPrivate = definition && "private" in definition && definition.private === true;
        return [
          [name, { collection, entry, passage: { text: isPrivate ? null : text, field, at } }],
        ];
      });
    }),
    { concurrency: "unbounded" },
  );
  const byName = new Map(found.flat());
  return [...candidates.keys()].flatMap((name) => byName.get(name) ?? []).slice(0, limit);
});
