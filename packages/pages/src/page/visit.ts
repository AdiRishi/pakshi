import type { SiteDefinition } from "@repo/definition";
import {
  chooseLanguage,
  languageInAddress,
  pickLanguage,
  type Reader,
} from "@repo/definition/texts";
import { readVisitorCookie } from "@repo/definition/wire";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";

/** What every page wants to know about the request for it. */
export interface Visit {
  readonly url: URL;
  /** The parts of the path that the route has a name for, such as `:secret`. */
  readonly params: HttpRouter.RouteContext["Service"]["params"];
  readonly headers: Headers;
  readonly language: Reader;
  /** The language to remember for the next of these pages, or `null` if the browser knows it. */
  readonly remembers: string | null;
  /** Whether it is shown inside a page of the site, as `<SignIn />` does. */
  readonly framed: boolean;
}

const isOwnPage = ({ pathname }: URL) => pathname.startsWith("/pakshi/");

/**
 * These pages have no language in their address, so they go on in that of the page that led here. From
 * one to the next, a cookie has it.
 */
function languageFor(
  { url: address, headers }: Request,
  { languages, texts, pages }: Pick<SiteDefinition, "languages" | "texts" | "pages">,
) {
  const url = new URL(address);
  const ofBrowser = pickLanguage(headers.get("Accept-Language") ?? "", languages);
  const referer = URL.parse(headers.get("Referer") ?? "");
  const from = referer?.origin === url.origin ? referer : null;
  // Somebody only passes through the site's own page for signing in, as through one of Pakshi's.
  const isOnTheWay = !from || isOwnPage(from) || from.pathname === pages.signIn;
  const led =
    languageInAddress(url, languages) ??
    (from ? languageInAddress(from, languages) : undefined) ??
    (isOnTheWay ? undefined : ofBrowser);
  const cookie = readVisitorCookie(headers, "language", url);
  const known = languages.find((one) => one === cookie) ?? ofBrowser;
  return {
    language: chooseLanguage(led ?? known, { languages, ...(texts && { texts }) }),
    remembers: led === undefined || led === known ? null : led,
  };
}

export const readVisit = Effect.gen(function* () {
  const { release } = yield* Call;
  const request = yield* Effect.orDie(
    HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest),
  );
  const { headers, url } = request;
  const visit: Visit = {
    url: new URL(url),
    params: yield* HttpRouter.params,
    headers,
    ...languageFor(request, release.definition),
    framed: headers.get("Sec-Fetch-Dest") === "iframe",
  };
  return { visit, request };
});

/**
 * Goes on in the same language on a page of the site. It says so in the address, unless the page has
 * one there already or the site has only one.
 */
export const inLanguage = Effect.fnUntraced(function* (page: URL, language: string) {
  const { languages } = (yield* Call).release.definition;
  const url = new URL(page);
  if (languages.length > 1 && languageInAddress(url, languages) === undefined)
    url.searchParams.set("language", language);
  return url;
});

/** Browsers add `Origin` to every form that they send, and no page can change it. */
export const isFromThisSite = ({ headers, url }: Visit) => headers.get("Origin") === url.origin;

/**
 * Where to go when somebody is done. Anybody can write the address of a page, so another site is
 * replaced by `otherwise`, a path of this one. Use all of the URL, because `//` at the start of a path
 * would lead away again.
 */
export function returnAddress(
  { url }: Pick<Visit, "url">,
  asked: string | null,
  otherwise = "/",
): URL {
  const home = new URL(otherwise, url);
  const address = asked === null ? home : (URL.parse(asked, home) ?? home);
  // The origin of a `blob:` address is that of the site as well.
  const isOwn = address.origin === home.origin && address.protocol === home.protocol;
  return isOwn ? address : home;
}

/** The page of the site that led here, for a link that doesn't say where to return to. */
export function cameFrom({ headers, framed }: Pick<Visit, "headers" | "framed">) {
  const page = URL.parse(headers.get("Referer") ?? "");
  return framed || (page && isOwnPage(page)) ? null : (page?.href ?? null);
}
