import type { ValueObject } from "@repo/module/site";
import { redirect } from "@tanstack/react-router";

import { currentContext } from "../calling/context.ts";
import { collectionOf, type Scope } from "../scope.ts";
import type { ReadOptions } from "./client.ts";

/**
 * Sends a visitor from an old address of an entry to the one that it has now. It only does that on
 * the page itself, because the site also finds an entry by an old address in a link.
 */
export function leaveOldAddress(
  scope: Scope,
  name: string,
  key: ValueObject,
  entry: ValueObject | null,
  { language = scope.definition.languages[0] }: ReadOptions,
) {
  const { path } = collectionOf(scope, name);
  const { origin, page, visitor } = currentContext();
  // Staff who look at a draft stay at the address that they opened.
  if (!entry || path === undefined || !visitor || visitor.preview !== null) return;
  const words: ValueObject = { ...entry, ...key, language };
  // SAFETY: Only slugs and the language can be in a path, and both are text.
  const asked = path.replaceAll(/\$(\w+)/gu, (_, word: string) => words[word] as string);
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
