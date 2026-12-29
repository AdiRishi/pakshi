import { authorError } from "@repo/module/site";

import type { Returned } from "./call.ts";
import type { Go } from "./types.ts";

/** Where an answer leads. It isn't in the answer itself, so that nobody builds one by hand. */
const places = new WeakMap<object, string>();

/** Marks what a payment or a checkout gives, so that an action can return it as it is. */
export function leadTo<Answer extends { readonly url: string }>(answer: Answer) {
  places.set(answer, answer.url);
  // SAFETY: `Go` only says that the object is in `places`.
  return answer as Answer & Go;
}

/**
 * After the action, the visitor goes here: to a page of the site, such as "/thanks", or to another
 * address. What `site.payments.start` and `site.shop.checkout` give can be returned as it is.
 */
export const go = (to: string): Go => leadTo({ url: to });

/** Where to go, as an address that a browser may open. */
export function addressIn(answer: Returned, origin: string): string | null {
  const place = answer instanceof Object ? places.get(answer) : undefined;
  if (place === undefined) return null;
  const url = URL.parse(place, origin);
  if (!url || !["http:", "https:"].includes(url.protocol))
    throw authorError("go() takes a page of the site or an address that begins with https://.");
  const path = url.pathname + url.search + url.hash;
  // A path that begins with two slashes would lead to another website.
  return url.origin === origin && !path.startsWith("//") ? path : url.href;
}
