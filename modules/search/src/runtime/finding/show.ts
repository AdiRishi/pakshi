import { Published } from "@repo/data";
import { Call } from "@repo/runtime";
import * as Effect from "effect/Effect";

import type { Found } from "../../contract/index.ts";
import type { Passage } from "../index/passages.ts";
import type { Asked } from "./among.ts";

/** An entry can have been withdrawn a moment ago, and then another one takes its place. */
export const inReserve = 5;

/** Reads the entries as they are now, so that nobody finds one that was withdrawn. */
export const show = Effect.fnUntraced(function* (
  ranked: readonly Passage[],
  { limit, language }: Asked,
) {
  const { search = {}, collections } = (yield* Call).release.definition;
  const published = yield* Published;
  // The index can still know a field that the site has just taken out of `search`.
  const candidates = ranked
    .filter(({ collection, field }) => search[collection]?.includes(field))
    .slice(0, limit + inReserve);
  const byCollection = Map.groupBy(candidates, ({ collection }) => collection);
  const entries = new Map(
    yield* Effect.forEach(
      byCollection,
      ([collection, passages]) =>
        Effect.map(
          published.read(
            collection,
            passages.map(({ entry }) => entry),
            language,
          ),
          (found) => [collection, found] as const,
        ),
      { concurrency: "unbounded" },
    ),
  );
  return candidates
    .flatMap(({ collection, entry: id, field, at, text }): readonly Found[] => {
      const entry = entries.get(collection)?.get(id);
      if (!entry) return [];
      const definition = collections[collection]?.fields[field];
      const isPrivate = definition && "private" in definition && definition.private === true;
      return [{ collection, entry, passage: { text: isPrivate ? null : text, field, at } }];
    })
    .slice(0, limit);
});
