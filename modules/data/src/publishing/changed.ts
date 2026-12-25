import type { Json } from "@repo/definition";
import { hash } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { Draft } from "./draft.ts";

/**
 * What visitors see in each language, as two hashes: of what all languages share, and of the
 * language's own. A draft with other hashes has changes that nobody sees yet.
 */
export const Live = Schema.Record(Schema.String, Schema.Tuple([Schema.String, Schema.String]));
export type Live = typeof Live.Type;
const writeLive = Schema.encodeSync(Schema.fromJsonString(Live));

const readObject = Schema.decodeUnknownOption(Schema.JsonObject);

/** The same text for the same values, in whatever order somebody saved them. */
function canonical(value: Json): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join()}]`;
  const object = Option.getOrUndefined(readObject(value));
  if (!object) return JSON.stringify(value);
  const entries = Object.entries(object).filter(([, inside]) => inside !== null);
  return `{${entries
    .sort(([one], [other]) => (one < other ? -1 : 1))
    .map(([key, inside]) => `${JSON.stringify(key)}:${canonical(inside)}`)
    .join()}}`;
}

const fingerprint = (value: Json) =>
  Effect.map(hash(canonical(value)), (whole) => whole.slice(0, 16));

/** What to keep beside a draft, once it is saved, or published in some languages. */
export const compareWithLive = Effect.fnUntraced(function* (
  { shared, languages, seo }: Draft,
  live: Live,
  publishedNow: readonly string[] = [],
) {
  const sharedNow = yield* fingerprint(shared);
  const known = [...new Set([...Object.keys(live), ...publishedNow])];
  const compared = yield* Effect.forEach(
    known,
    Effect.fnUntraced(function* (language) {
      const own = yield* fingerprint([languages[language] ?? {}, seo[language] ?? {}]);
      const [liveShared, liveOwn] = live[language] ?? [];
      // Publishing one language shows what all share in the others as well.
      const next = [
        publishedNow.length ? sharedNow : (liveShared ?? sharedNow),
        publishedNow.includes(language) ? own : (liveOwn ?? own),
      ] as const;
      const isRewritten = next[1] !== own;
      return { language, next, isRewritten, isChanged: next[0] !== sharedNow || isRewritten };
    }),
  );
  return {
    live: writeLive(Object.fromEntries(compared.map(({ language, next }) => [language, next]))),
    changed: JSON.stringify(
      compared.flatMap(({ language, isChanged }) => (isChanged ? [language] : [])),
    ),
    rewritten: JSON.stringify(
      compared.flatMap(({ language, isRewritten }) => (isRewritten ? [language] : [])),
    ),
  };
});
