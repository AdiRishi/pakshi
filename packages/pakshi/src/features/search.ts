import type { Collection } from "../data/collections.ts";
import type { ReadOne } from "../data/entries.ts";
import type { ValueObject } from "../data/value.ts";
import type { SiteDefinition, Language } from "../definition/site-definition.ts";
import { languageOf, collectionOf, withFullNames, type Scope } from "../scope.ts";
import type { LanguageArgs } from "./shop.ts";

type SearchNames<S extends SiteDefinition> = keyof S["search"] & keyof S["data"] & string;
type OneEntry<Names extends string> = {
  [N in Names]: { readonly [K in N]: string } & { readonly [K in Exclude<Names, N>]?: never };
}[Names];
export interface Search<S extends SiteDefinition> {
  /**
   * The entries that answer this best, best first, each with the words that do. It understands
   * questions and other words for the same thing. Empty when nothing comes close. Call `site.rateLimit`
   * before it. Pakshi keeps no record of what people ask.
   */
  find<const N extends SearchNames<S> = SearchNames<S>>(
    words: string,
    ...options: LanguageArgs<S, SearchOptions<N>>
  ): Promise<readonly Found<S, N>[]>;
  /** What is most like this entry, for "More like this", as in `like({ talks: talk.id })`. */
  like<const N extends SearchNames<S> = SearchNames<S>>(
    entry: OneEntry<SearchNames<S>>,
    ...options: LanguageArgs<S, SearchOptions<N>>
  ): Promise<readonly Found<S, N>[]>;
}
interface SearchOptions<N> {
  /** Only these collections. */
  in?: readonly [N, ...N[]];
  /** At most this many, up to 20. The default is 10. */
  limit?: number;
}
type LooksInPrivate<S extends SiteDefinition, N extends keyof S["data"]> =
  S["data"][N] extends Collection<any, infer F, any, any>
    ? S["search"] extends { readonly [K in N & string]: readonly (infer Name extends string)[] }
      ? true extends (
          Name extends keyof F ? (F[Name] extends { private: true } ? true : false) : false
        )
        ? true
        : false
      : false
    : false;
type Found<S extends SiteDefinition, N> = N extends keyof S["data"] & string
  ? {
      readonly collection: N;
      readonly entry: ReadOne<S["data"][N], false, Language<S>, false>;
      /** The sentences that match best. */
      readonly passage: {
        /** `null` if they are in a private field. Say who may read them. */
        readonly text: LooksInPrivate<S, N> extends true ? string | null : string;
        /** The name of the field that they are in. */
        readonly field: string;
        /** Seconds into the talk, from a transcript, or `null`. */
        readonly at: number | null;
      };
    }
  : never;

export interface WrittenSearch {
  readonly in?: readonly string[];
  readonly limit?: number;
  readonly language?: string;
}

export function searchClient(scope: Scope) {
  const { ask } = scope;
  const options = ({ in: names, limit = 10, language }: WrittenSearch = {}) => ({
    in: names?.map((name) => collectionOf(scope, name).fullName) ?? null,
    limit,
    language: languageOf(scope, language),
  });
  return {
    find: async (words: string, search?: WrittenSearch) =>
      ask<readonly ValueObject[]>("search.find", { words, ...options(search) }),
    like: async (entry: { readonly [collection: string]: string }, search?: WrittenSearch) =>
      ask<readonly ValueObject[]>("search.like", {
        entry: withFullNames(scope, entry),
        ...options(search),
      }),
  };
}
