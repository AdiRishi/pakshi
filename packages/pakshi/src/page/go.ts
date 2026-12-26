import type { Returned } from "./call.ts";
import type { Go } from "./types.ts";

class Going {
  readonly to: string;
  constructor(to: string) {
    this.to = to;
  }
}

/**
 * After the action, the visitor goes here: to a page of the site, such as "/thanks", or to another
 * address, such as the `url` of a payment.
 */
export function go(to: string): Go {
  // SAFETY: `Go` hides what it is made of, so that nobody builds one by hand.
  return new Going(to) as never;
}

/** Where to go, as an address that a browser may open. */
export function addressIn(answer: Returned, origin: string): string | null {
  if (!(answer instanceof Going)) return null;
  const url = URL.parse(answer.to, origin);
  if (!url || !["http:", "https:"].includes(url.protocol))
    throw new Error("go() takes a page of the site or an address that begins with https://.");
  const path = url.pathname + url.search + url.hash;
  // A path that begins with two slashes would lead to another website.
  return url.origin === origin && !path.startsWith("//") ? path : url.href;
}
