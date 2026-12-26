import type { Json } from "@repo/definition/wire";
import { hash } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { Draft } from "./draft.ts";

/** `null` for the same as in the draft beside it, whose values Pakshi changed without a hash. */
const Hash = Schema.NullOr(Schema.String);
/**
 * What visitors see in each language, as two hashes: of what all languages share, and of the
 * language's own. A draft with other hashes has changes that nobody sees yet.
 */
export const Live = Schema.Record(Schema.String, Schema.Tuple([Hash, Hash]));
export type Live = typeof Live.Type;
const writeLive = Schema.encodeSync(Schema.fromJsonString(Live));

const readObject = Schema.decodeUnknownOption(Schema.JsonObject);

/** The same text for the same values, in whatever order somebody saved them. */
export function canonical(value: Json): string {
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

const fingerprintOf = ({ languages, seo }: Draft, language: string) =>
  fingerprint([languages[language] ?? {}, seo[language] ?? {}]);

interface Before {
  readonly draft: Draft;
  readonly live: Live;
}

interface GoingOut {
  /** What visitors get, which is an earlier draft for something that was planned. */
  readonly draft: Draft;
  readonly languages: readonly string[];
}

/** Whether two drafts would show visitors the same in these languages. */
export function isSameIn(languages: readonly string[], one: Draft, other: Draft) {
  const [first, second] = [one, other].map(({ shared, languages: own, seo }) =>
    canonical([shared, ...languages.map((language) => [own[language] ?? {}, seo[language] ?? {}])]),
  );
  return first === second;
}

/** What to keep beside a draft, once it is saved, or published in some languages. */
export const compareWithLive = Effect.fnUntraced(function* (
  draft: Draft,
  { draft: before, live }: Before,
  out?: GoingOut,
) {
  const sharedNow = yield* fingerprint(draft.shared);
  const sharedOut = out && (yield* fingerprint(out.draft.shared));
  const sharedBefore = yield* fingerprint(before.shared);
  const known = [...new Set([...Object.keys(live), ...(out?.languages ?? [])])];
  const compared = yield* Effect.forEach(
    known,
    Effect.fnUntraced(function* (language) {
      const own = yield* fingerprintOf(draft, language);
      const ownBefore = yield* fingerprintOf(before, language);
      const [liveShared, liveOwn] = live[language] ?? [];
      const ownOut = out?.languages.includes(language)
        ? yield* fingerprintOf(out.draft, language)
        : undefined;
      // Publishing one language shows what all share in the others as well.
      const next = [
        sharedOut ?? liveShared ?? sharedBefore,
        ownOut ?? liveOwn ?? ownBefore,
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
