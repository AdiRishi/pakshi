import { chooseLanguage } from "@repo/definition/texts";
import { signInPage } from "@repo/definition/wire";
import { Call } from "@repo/module/runtime";
import { inLanguage, returnAddress, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";

import type { FromBrowser } from "../contract/index.ts";

/** The browser that signs in: on a page of Pakshi, or on one of the site that asks for it. */
export type OfBrowser = Pick<Visit, "url" | "headers" | "language">;

/** The browser of a visitor, as the site describes it. The cookies that count come beside it. */
export const describedBy = Effect.fnUntraced(function* ({ origin, reads }: FromBrowser) {
  const browser: OfBrowser = {
    url: new URL(origin),
    headers: new Headers(),
    language: chooseLanguage(reads, (yield* Call).release.definition),
  };
  return browser;
});

/**
 * Where somebody goes once they are in: to the page that they came from, or to the one that the site
 * names for those who came from none.
 */
export const addressAfter = Effect.fnUntraced(function* (
  browser: Pick<OfBrowser, "url">,
  asked: string | null,
) {
  const { pages } = (yield* Call).release.definition;
  const address = returnAddress(browser, asked, pages.afterSignIn);
  // From there, somebody who is signed in would be led back to it for ever.
  return address.pathname === pages.signIn
    ? returnAddress(browser, null, pages.afterSignIn)
    : address;
});

/** The page of the site where people sign in, for somebody who goes on to `returnTo` afterwards. */
export const ownSignInPage = Effect.fnUntraced(function* (
  { url, language }: Pick<OfBrowser, "url" | "language">,
  returnTo: URL,
) {
  const { pages } = (yield* Call).release.definition;
  const page = new URL(pages.signIn ?? signInPage, url);
  page.searchParams.set("returnTo", pathOf(returnTo));
  return yield* inLanguage(page, language.tag);
});

/** The address within the site. A path that begins with two slashes would lead to another one. */
export const pathOf = ({ href, pathname, search, hash }: URL) =>
  pathname.startsWith("//") ? href : pathname + search + hash;
