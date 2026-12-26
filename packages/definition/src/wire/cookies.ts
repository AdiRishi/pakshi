/**
 * `session` is who signed in, `guest` a browser, and `preview` a member of staff who looks at a draft.
 * `last` is a mark of the account that signed in here last. `waiting` has the site's words for what goes
 * on after the sign-in, and `done` says which form has just worked. `signing-in` says how far somebody is
 * on the site's own sign-in page. `language` is the one in which somebody came to Pakshi's own pages.
 */
export type VisitorCookie =
  | "session"
  | "guest"
  | "preview"
  | "last"
  | "waiting"
  | "done"
  | "signing-in"
  | "language";

/** In local development the site uses localhost and Studio uses 127.0.0.1. */
export const isPlainLocalhost = ({ protocol, hostname }: URL) =>
  protocol === "http:" && (hostname === "localhost" || hostname === "127.0.0.1");

export const visitorCookieName = (cookie: VisitorCookie, address: URL) =>
  `${isPlainLocalhost(address) ? "" : "__Host-"}pakshi-${cookie}`;

export interface NewCookie {
  readonly kept: VisitorCookie;
  /** Letters, digits and hyphens. Nothing removes the cookie. */
  readonly value: string | null;
  /** `null` until the browser is closed. */
  readonly seconds: number | null;
  /**
   * For a page that another site shows in a frame. The browser keeps it for that site alone, so
   * visits to this one don't have it.
   */
  readonly inFrame?: boolean;
}

/** Writes a `Set-Cookie` header that no script can read. */
export const writeCookie = ({ kept, value, seconds, inFrame = false }: NewCookie, address: URL) =>
  [
    `${visitorCookieName(kept, address)}=${value ?? ""}`,
    ...(value === null ? ["Max-Age=0"] : seconds === null ? [] : [`Max-Age=${seconds}`]),
    "Path=/",
    "HttpOnly",
    ...(inFrame ? ["SameSite=None", "Partitioned"] : ["SameSite=Lax"]),
    ...(isPlainLocalhost(address) && !inFrame ? [] : ["Secure"]),
  ].join("; ");

/**
 * Reads one of them. The site and the Runtime both use it, because a name that one of them accepts
 * and the other doesn't would let another address set who a visitor is.
 */
export function readVisitorCookie(headers: Headers, cookie: VisitorCookie, address: URL) {
  const start = `${visitorCookieName(cookie, address)}=`;
  const cookies = (headers.get("Cookie") ?? "").split(";").map((one) => one.trim());
  return cookies.find((one) => one.startsWith(start))?.slice(start.length) || null;
}

/**
 * Names the page that a browser asks for data for. While somebody goes to it, `Referer` can still be
 * the page before.
 */
export const pageHeader = "Pakshi-Page";

/** Names the page before this one, where a browser asks for data on the way to it. */
export const cameFromHeader = "Pakshi-Came-From";

/** With this in its answer, the Runtime asks the site to leave the guest's cookie in the browser. */
export const rememberGuestHeader = "Pakshi-Remember-Guest";
