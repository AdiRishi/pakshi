/** What a visitor's browser keeps: who signed in, or an ID for somebody who hasn't. */
export type VisitorCookie = "session" | "guest";

/** Browsers only accept the `__Host-` prefix and `Secure` with HTTPS, which localhost doesn't have. */
export const isPlainLocalhost = ({ protocol, hostname }: URL) =>
  protocol === "http:" && hostname === "localhost";

export const visitorCookieName = (cookie: VisitorCookie, address: URL) =>
  `${isPlainLocalhost(address) ? "" : "__Host-"}pakshi-${cookie}`;

/**
 * Reads one of them. The site and the Runtime both use it, because a name that one of them accepts
 * and the other doesn't would let another address set who a visitor is.
 */
export function readVisitorCookie({ headers, url }: Request, cookie: VisitorCookie) {
  const start = `${visitorCookieName(cookie, new URL(url))}=`;
  const cookies = (headers.get("Cookie") ?? "").split(";").map((one) => one.trim());
  return cookies.find((one) => one.startsWith(start))?.slice(start.length) || null;
}
