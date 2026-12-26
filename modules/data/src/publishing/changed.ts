import { keyOfWords, writtenWords } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { isNothing, type Stored } from "@repo/fields";
import { hash } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { Collection } from "../schema/layout.ts";
import type { Draft } from "./draft.ts";
import { withoutGone } from "./values-in.ts";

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

const isEmpty = (value: Json) => isNothing(value) || value === "";
/**
 * What one language says. An item in which it says nothing is as good as none, because whoever adds
 * one in another language changes nothing here.
 */
const saidIn = ({ languages, seo }: Draft, language: string, others: Stored = {}): Json => {
  const own = Object.entries({ ...languages[language], ...others }).flatMap(
    ([key, value]): [string, Json][] => {
      if (keyOfWords(key) === undefined) return [[key, value]];
      const words = writtenWords(value, isEmpty);
      return words.length ? [[key, words]] : [];
    },
  );
  return [Object.fromEntries(own), seo[language] ?? {}];
};

const fingerprintOf = (draft: Draft, language: string, others?: Stored) =>
  fingerprint(saidIn(draft, language, others));

/** The words in shared items that visitors read in another language, before and after a publication. */
export interface WordsElsewhere {
  readonly before: Stored;
  readonly after: Stored;
}

interface Before {
  readonly draft: Draft;
  readonly live: Live;
}

interface GoingOut {
  /** What visitors get, which is an earlier draft for something that was planned. */
  readonly draft: Draft;
  readonly languages: readonly string[];
  /** The other languages as they went online last, and what this changes in each. */
  readonly online: Draft;
  readonly elsewhere: ReadonlyMap<string, WordsElsewhere>;
}

/** Whether two drafts would show visitors the same in these languages. */
export function isSameIn(languages: readonly string[], one: Draft, other: Draft) {
  const [first, second] = [one, other].map((draft) =>
    canonical([draft.shared, ...languages.map((language) => saidIn(draft, language))]),
  );
  return first === second;
}

/** What to keep beside a draft, once it is saved, or published in some languages. */
export const compareWithLive = Effect.fnUntraced(function* (
  collection: Collection,
  draft: Draft,
  { draft: before, live }: Before,
  out?: GoingOut,
) {
  const read = withoutGone(collection, draft);
  const sharedNow = yield* fingerprint(draft.shared);
  const sharedOut = out && (yield* fingerprint(out.draft.shared));
  const sharedBefore = yield* fingerprint(before.shared);
  const known = [...new Set([...Object.keys(live), ...(out?.languages ?? [])])];
  const compared = yield* Effect.forEach(
    known,
    Effect.fnUntraced(function* (language) {
      const own = yield* fingerprintOf(draft, language);
      const ownBefore = yield* fingerprintOf(before, language);
      const [liveShared, was] = live[language] ?? [];
      const there = out?.elsewhere.get(language);
      // An item that goes from the page takes its words along, and nobody has changed them.
      const liveOwn =
        out && there && was === (yield* fingerprintOf(out.online, language, there.before))
          ? yield* fingerprintOf(out.online, language, there.after)
          : was;
      const ownOut = out?.languages.includes(language)
        ? yield* fingerprintOf(out.draft, language)
        : undefined;
      // Publishing one language shows what all share in the others as well.
      const next = [
        sharedOut ?? liveShared ?? sharedBefore,
        ownOut ?? liveOwn ?? ownBefore,
      ] as const;
      // The draft keeps the words of an item that somebody took out, and nobody reads those.
      const isRewritten = next[1] !== own && next[1] !== (yield* fingerprintOf(read, language));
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
