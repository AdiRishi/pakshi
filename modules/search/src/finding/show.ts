import { Published } from "@repo/data";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Found } from "../contract/index.ts";
import type { Passage } from "../indexing/passages.ts";
import type { Asked } from "./among.ts";

/** An entry can have been withdrawn a moment ago, and then another one takes its place. */
export const inReserve = 5;

const withoutSpaces = (text: string) => text.replaceAll(/\s+/gu, "");
const nameOf = (...names: readonly string[]) => names.join("/");

/**
 * Shows each entry as it is now, with its best passage that it still says, in the language of that
 * passage. The index can be behind, and it never decides what a visitor may read.
 */
export const show = Effect.fnUntraced(function* (
  ranked: readonly Passage[],
  { limit, currency }: Pick<Asked, "limit" | "currency">,
) {
  const { search = {}, collections } = (yield* Call).release.definition;
  const { read, texts } = yield* Published;
  const candidates = [
    ...Map.groupBy(ranked, ({ collection, entry }) => nameOf(collection, entry)).values(),
  ].slice(0, limit + inReserve);

  const found = yield* Effect.forEach(
    Map.groupBy(candidates.flat(), ({ collection, language }) => nameOf(collection, language)),
    Effect.fnUntraced(function* ([, [first, ...others]]) {
      if (!first) return [];
      const { collection, language } = first;
      const ids = [...new Set([first, ...others].map(({ entry }) => entry))];
      const fields = search[collection] ?? [];
      const [entries, now] = yield* Effect.all(
        [
          read(collection, ids, language, currency),
          texts(collection, ids, { fields, languages: [language] }),
        ],
        { concurrency: 2 },
      );
      return now.flatMap(({ id, fields: said }) => {
        const entry = entries.get(id);
        const words = new Map(
          said.map(({ field, lines }) => [
            field,
            withoutSpaces(lines.map(({ text }) => text).join("")),
          ]),
        );
        return entry ? [[nameOf(collection, id, language), { entry, words }] as const] : [];
      });
    }),
    { concurrency: "unbounded" },
  );
  const published = new Map(found.flat());

  return candidates
    .flatMap((passages): readonly Found[] => {
      for (const { collection, entry: id, language, field, at, text } of passages) {
        const { entry, words } = published.get(nameOf(collection, id, language)) ?? {};
        if (!entry || !words?.get(field)?.includes(withoutSpaces(text))) continue;
        const definition = collections[collection]?.fields[field];
        const isPrivate = definition && "private" in definition && definition.private === true;
        return [
          { collection, language, entry, passage: { text: isPrivate ? null : text, field, at } },
        ];
      }
      return [];
    })
    .slice(0, limit);
});
