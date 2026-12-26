import type { ValueObject } from "@repo/module/site";
import { redirect } from "@tanstack/react-router";

import { currentContext, originOf } from "../calling/context.ts";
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
  const needed = ["url", "seo", ...wordsIn(path).filter((word) => word in fields)];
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

/**
 * Sends a visitor from an old address of an entry to the one that it has now. It only does that on
 * the page itself, because the site also finds an entry by an old address in a link.
 */
export function leaveOldAddress(
  scope: Scope,
  name: string,
  key: ValueObject,
  entry: ValueObject | null,
  options: ReadOptions,
) {
  const { path } = collectionOf(scope, name);
  const context = currentContext();
  const { page, visitor } = context;
  // Staff who look at a draft stay at the address that they opened.
  if (!entry || path === undefined || !visitor || visitor.preview !== null) return;
  const { language = languageHere(scope.definition) } = options;
  const words: ValueObject = { ...entry, ...key, language };
  // SAFETY: Only slugs and the language can be in a path, and both are text.
  const asked = path.replaceAll(/\$(\w+)/gu, (_, word: string) => words[word] as string);
  const origin = originOf(context);
  const here = new URL(page, origin);
  // SAFETY: Every entry of a collection with a path has its address.
  const now = new URL(entry.url as string);
  if (new URL(asked, origin).pathname !== here.pathname || now.pathname === here.pathname) return;
  now.search = here.search;
  throw redirect({
    href: now.href,
    statusCode: 301,
    // Staff can give the old address to another entry, so a browser has to ask again.
    headers: { "Cache-Control": "no-cache" },
  });
}
