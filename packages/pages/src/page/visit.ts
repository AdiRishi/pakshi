import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";

import { chooseLanguage, type Language } from "../language.ts";

/** What every page wants to know about the request for it. */
export interface Visit {
  readonly url: URL;
  readonly headers: Headers;
  readonly language: Language;
  /** Whether it is shown inside a page of the site, as `<SignIn />` does. */
  readonly framed: boolean;
}

export const readVisit = Effect.gen(function* () {
  const { release } = yield* Call;
  const request = yield* Effect.orDie(
    HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest),
  );
  const { headers, url } = request;
  const visit: Visit = {
    url: new URL(url),
    headers,
    language: chooseLanguage(headers.get("Accept-Language") ?? "", release.definition.languages),
    framed: headers.get("Sec-Fetch-Dest") === "iframe",
  };
  return { visit, request };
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
  return framed || page?.pathname.startsWith("/pakshi/") ? null : (page?.href ?? null);
}
