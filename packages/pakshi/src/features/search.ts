import type { Collection, ReadOne, ValueObject } from "@repo/module/site";

import type { InCurrency, PricedIn } from "../data/client-types.ts";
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
   *
   * With several languages, as in `{ language: ["fr", "en"] }`, it is one list, and each entry is in
   * the language that answers best.
   */
  find<const N extends SearchNames<S> = SearchNames<S>>(
    words: string,
    ...options: LanguageArgs<
      S,
      SearchOptions<N> & InCurrency<PricedIn<S["data"]>>,
      Language<S> | OneOrMore<Language<S>>
    >
  ): Promise<readonly FoundIn<S, N>[]>;
  /** What is most like this entry, for "More like this", as in `like({ talks: talk.id })`. */
  like<const N extends SearchNames<S> = SearchNames<S>>(
    entry: OneEntry<SearchNames<S>>,
    ...options: LanguageArgs<S, SearchOptions<N> & InCurrency<PricedIn<S["data"]>>>
  ): Promise<readonly FoundIn<S, N>[]>;
}
type OneOrMore<Item> = readonly [Item, ...Item[]];
interface SearchOptions<N> {
  /** Only these collections. */
  in?: OneOrMore<N>;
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
export interface Found<Name, Language, Entry, Text> {
  readonly collection: Name;
  /** The language of `entry` and `passage`. */
  readonly language: Language;
  readonly entry: Entry;
  /** The sentences that match best. */
  readonly passage: {
    /** `null` if they are in a private field. Say who may read them. */
    readonly text: Text;
    /** The name of the field that they are in. */
    readonly field: string;
    /** Seconds into the talk, from a transcript, or `null`. */
    readonly at: number | null;
  };
}
type FoundIn<S extends SiteDefinition, N> = N extends keyof S["data"] & string
  ? Found<
      N,
      Language<S>,
      ReadOne<S["data"][N], false, Language<S>, false>,
      LooksInPrivate<S, N> extends true ? string | null : string
    >
  : never;
type FoundAnywhere = Found<string, string, ValueObject, string | null>;

export interface WrittenSearch {
  readonly in?: readonly string[];
  readonly limit?: number;
  readonly currency?: string;
}

export function searchClient(scope: Scope) {
  const { ask } = scope;
  const where = ({ in: names, limit = 10, currency }: WrittenSearch) => ({
    in: names?.map((name) => collectionOf(scope, name).fullName) ?? null,
    limit,
    ...(currency !== undefined && { currency }),
  });
  return {
    find: async (
      words: string,
      search: WrittenSearch & { readonly language?: string | readonly string[] } = {},
    ): Promise<readonly FoundAnywhere[]> => {
      const [first, ...others] = [search.language ?? []].flat();
      return ask("search.find", {
        words,
        ...where(search),
        languages: first === undefined ? null : [first, ...others],
      });
    },
    like: async (
      entry: { readonly [collection: string]: string },
      search: WrittenSearch & { readonly language?: string } = {},
    ): Promise<readonly FoundAnywhere[]> =>
      ask("search.like", {
        entry: withFullNames(scope, entry),
        ...where(search),
        language: languageOf(scope, search.language),
      }),
  };
}
