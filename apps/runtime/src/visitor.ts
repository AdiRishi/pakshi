import { readCookie } from "@repo/pages";
import type { Visitor } from "@repo/runtime";

/** Who asks for something under `/pakshi/`, from the cookies that the site passes on. */
export function readVisitor({ headers, url }: Request): Visitor {
  const address = new URL(url);
  return {
    session: readCookie(headers, "session", address),
    guest: readCookie(headers, "guest", address),
    address: headers.get("CF-Connecting-IP"),
  };
}

/**
 * The site offers a new ID for a browser that has none. Only an ID that something used is worth a
 * cookie, so this notices when a module reads it.
 */
export function watchGuest(visitor: Visitor | null) {
  let read = false;
  const seen = visitor && {
    session: visitor.session,
    address: visitor.address,
    get guest() {
      read ||= visitor.guest !== null;
      return visitor.guest;
    },
  };
  return { seen, wasRemembered: () => read };
}
