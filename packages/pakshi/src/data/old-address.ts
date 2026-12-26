import type { ValueObject } from "@repo/module/site";
import { redirect } from "@tanstack/react-router";

import { currentContext } from "../calling/context.ts";
import { collectionOf, languageHere, type Scope } from "../scope.ts";
import type { ReadOptions } from "./client.ts";

const wordsIn = (path: string) => [...path.matchAll(/\$(\w+)/gu)].flatMap(([, word]) => word ?? []);

/** What `leaveOldAddress` and the head of the page need, also if a page selects only a photo. */
export function withPage<Options extends ReadOptions>(
  scope: Scope,
  name: string,
  options: Options,
): Options {
  const { path, fields } = collectionOf(scope, name);
  if (path === undefined || !options.select || !Object.keys(options.select).length) return options;
  const needed = ["url", "seo", "language", ...wordsIn(path).filter((word) => word in fields)];
  return {
    ...options,
    select: {
      ...options.select,
      ...Object.fromEntries(needed.map((word) => [word, true] as const)),
    },
  };
}

/** The entry without what only `withPage` had asked for. */
export const onlyChosen = (
  entry: ValueObject,
  { select = {}, include = {} }: ReadOptions,
): ValueObject =>
  Object.fromEntries(
    Object.entries(entry).filter(
      ([name]) => name === "id" || name === "opened" || select[name] || include[name],
    ),
  );

/** The address of an entry in the language that a page asked for, under the key that it asked by. */
export function addressAsked(
  scope: Scope,
  path: string,
  words: ValueObject,
  { language = languageHere(scope.definition) }: ReadOptions,
) {
  // SAFETY: Only slugs and the language can be in a path, and both are text.
  const asked = path.replaceAll(
    /\$(\w+)/gu,
    (_, word: string) => (word === "language" ? language : words[word]) as string,
  );
  const { origin, pathname } = new URL(asked, currentContext().origin);
  return { language, href: origin + pathname };
}

/**
 * Sends a visitor from an old address of an entry to the one that it has now. It only does that on
 * the page itself, because the site also finds an entry by an old address in a link.
 */
export function leaveOldAddress(entry: ValueObject, asked: ReturnType<typeof addressAsked>) {
  const { origin, page, visitor } = currentContext();
  // Staff who look at a draft stay at the address that they opened.
  if (!visitor || visitor.preview !== null) return;
  // With `fallback`, a page shows an entry that has no address in its language.
  if (entry.language !== asked.language) return;
  const here = new URL(page, origin);
  // SAFETY: Every entry of a collection with a path has its address.
  const now = new URL(entry.url as string);
  if (asked.href !== here.origin + here.pathname || now.pathname === here.pathname) return;
  now.search = here.search;
  throw redirect({
    href: now.href,
    statusCode: 301,
    // Staff can give the old address to another entry, so a browser has to ask again.
    headers: { "Cache-Control": "no-cache" },
  });
}
