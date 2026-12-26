import { oldPathOf, pathOnSite } from "@repo/definition/values";
import { linkedPage, linkToPage, isSafeLink, type Json } from "@repo/definition/wire";
import { changeLinksIn, linksWithin, type Stored } from "@repo/fields";
import { Call, Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { Collections } from "../schema/collections.ts";
import { findPageAt } from "./page-at.ts";
import { readPages } from "./page-names.ts";
import { pathOf } from "./pages.ts";

/**
 * Gives a function that says where a link in these values leads now, for a page in some language. A
 * page that isn't online in it is better in another one than nowhere.
 */
export const readLinks = Effect.fnUntraced(function* (all: readonly Stored[]) {
  const pageOf = yield* readPages(
    all.flatMap((stored) => linksWithin(stored).flatMap((link) => linkedPage(link) ?? [])),
  );
  const collections = yield* (yield* Collections).all;
  const [first] = (yield* Call).release.definition.languages;
  return (language: string) =>
    (link: string): Json | undefined => {
      const page = linkedPage(link);
      if (!page) return isSafeLink(link) ? { $path: link } : undefined;
      const collection = collections.get(page.collection);
      const { published } = pageOf(page);
      const address =
        published.find(([one]) => one === language) ??
        published.find(([one]) => one === first) ??
        published[0];
      return collection && address
        ? { $path: `${pathOf(collection, address)}${page.ending}` }
        : undefined;
    };
});

/**
 * Gives a function that turns the addresses of pages of this site into links that follow them. One
 * that somebody typed or pasted so lasts as long as one that they chose. `language` is that of the
 * text, because a link to the same page in another language has to stay there.
 */
export const readTyped = Effect.fnUntraced(function* (all: readonly Stored[]) {
  const { address: site } = yield* Site;
  const collections = yield* (yield* Collections).all;
  const known = new Map<string, { readonly to: string; readonly language: string | null }>();
  const typed = new Set(all.flatMap(linksWithin));
  for (const link of typed) {
    if (!/^(?:https?:\/\/|\/)/iu.test(link) || !URL.canParse(link, site)) continue;
    const path = pathOnSite(link, site);
    const page = path === null ? undefined : yield* findPageAt(oldPathOf(path));
    if (!path || !page) continue;
    // Whoever follows it may find something there today, and has to go on finding it.
    if (!(yield* readPages([page]))(page).published.length) continue;
    const { search, hash } = new URL(path, site);
    const isInLanguage = collections.get(page.collection)?.definition.path?.includes("$language");
    known.set(link, {
      to: linkToPage(page, `${search}${hash}`),
      language: isInLanguage ? page.language : null,
    });
  }
  return (stored: Stored, language: string | null = null) =>
    known.size === 0
      ? stored
      : changeLinksIn(stored, (link) => {
          const page = known.get(link);
          const isSame = page?.language == null || language === null || page.language === language;
          return page && isSame ? page.to : link;
        });
});
