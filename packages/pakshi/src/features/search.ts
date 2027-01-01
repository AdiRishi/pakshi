import type { searchModes } from "@repo/definition";
import type { Checked, Filters, Collection, ReadOne, ValueObject } from "@repo/module/site";

import { encodeFilter } from "../data/encode.ts";
import type { InCurrency, InLanguage, PricedIn } from "../data/reads.ts";
import type { SiteDefinition, Language } from "../definition/site-definition.ts";
import { languageOf, collectionOf, withFullNames, type Scope } from "../scope.ts";

type Mode = (typeof searchModes)[number];
type SearchNames<S extends SiteDefinition> = keyof S["search"] & keyof S["data"] & string;
type SearchFilter<S extends SiteDefinition, N extends SearchNames<S>> = Filters<
  S["data"],
  S["data"][N],
  "visitor"
>;
type OneEntry<Names extends string> = {
  [N in Names]: { readonly [K in N]: string } & { readonly [K in Exclude<Names, N>]?: never };
}[Names];
export interface Search<S extends SiteDefinition> {
  /**
   * The best published matches, each with a passage. Call `site.rateLimit` first.
   * Use fullText for local words, semantic for meaning or hybrid for both.
   * Semantic search refuses with condition when AI Search is unavailable.
   *
   * With several languages, as in `{ language: ["fr", "en"] }`, it is one list, and each entry is in
   * the language that answers best.
   */
  find<
    const N extends SearchNames<S> = SearchNames<S>,
    const W extends SearchFilter<S, N> = SearchFilter<S, N>,
  >(
    words: string,
    options: InLanguage<Language<S> | OneOrMore<Language<S>>> &
      SearchOptions<S, N, W> & {
        /** Use exact to match a whole passage or entry ID, including punctuation and case. */
        mode: Mode | "exact";
      } & InCurrency<PricedIn<S["data"]>>,
  ): Promise<readonly FoundIn<S, N>[]>;
  /** What is most like this entry, for "More like this", as in `like({ talks: talk.id }, { mode: "hybrid" })`. */
  like<
    const N extends SearchNames<S> = SearchNames<S>,
    const W extends SearchFilter<S, N> = SearchFilter<S, N>,
  >(
    entry: OneEntry<SearchNames<S>>,
    options: { mode: Mode } & InLanguage<Language<S>> &
      SearchOptions<S, N, W> &
      InCurrency<PricedIn<S["data"]>>,
  ): Promise<readonly FoundIn<S, N>[]>;
}
type OneOrMore<Item> = readonly [Item, ...Item[]];
type SearchOptions<S extends SiteDefinition, N extends SearchNames<S>, W> = (
  | { in?: OneOrMore<N>; where?: never }
  | { in: readonly [N]; where: W & Checked<W, SearchFilter<S, N>> }
) & {
  /** At most this many, up to 20. The default is 10. */
  limit?: number;
};
type LooksInPrivate<S extends SiteDefinition, N extends keyof S["data"]> =
  S["data"][N] extends Collection<Collection["made"], infer F>
    ? S["search"] extends { readonly [K in N & string]: infer Selected }
      ? true extends {
          [K in keyof Selected & keyof F]: F[K] extends { private: true } ? true : false;
        }[keyof Selected & keyof F]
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
  readonly where?: ValueObject;
  readonly in?: readonly string[];
  readonly limit?: number;
  readonly currency?: string;
}

export function searchClient(scope: Scope) {
  const { ask } = scope;
  const where = ({ in: names, limit = 10, currency, where: filter }: WrittenSearch) => ({
    in: names?.map((name) => collectionOf(scope, name).fullName) ?? null,
    limit,
    ...(filter && { where: encodeFilter(names?.[0] ?? "search", filter) }),
    ...(currency !== undefined && { currency }),
  });
  return {
    find: async (
      words: string,
      search: WrittenSearch & {
        readonly mode: Mode | "exact";
        readonly language?: string | readonly string[];
      },
    ): Promise<readonly FoundAnywhere[]> => {
      const [first, ...others] = [search.language ?? languageOf(scope) ?? []].flat();
      return ask("search.find", {
        words,
        mode: search.mode,
        ...where(search),
        languages: first === undefined ? null : [first, ...others],
      });
    },
    like: async (
      entry: { readonly [collection: string]: string },
      search: WrittenSearch & { readonly mode: Mode; readonly language?: string },
    ): Promise<readonly FoundAnywhere[]> =>
      ask("search.like", {
        entry: withFullNames(scope, entry),
        mode: search.mode,
        ...where(search),
        language: languageOf(scope, search.language),
      }),
  };
}
