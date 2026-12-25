/** `session` is who signed in, `guest` a browser, and `sign-in` somebody who is signing in now. */
type Kept = "session" | "guest" | "sign-in";

const isLocal = ({ protocol, hostname }: URL) => protocol === "http:" && hostname === "localhost";

/**
 * The name of one of Pakshi's cookies. Browsers accept `__Host-` only from the site's own address, so
 * no other domain can plant one. They need HTTPS for it, which localhost doesn't have.
 */
export const cookieName = (kept: Kept, address: URL) =>
  `${isLocal(address) ? "" : "__Host-"}pakshi-${kept}`;

export interface NewCookie {
  readonly kept: Kept;
  /** Letters, digits and hyphens. Nothing removes the cookie. */
  readonly value: string | null;
  readonly seconds: number;
}

/** Writes a `Set-Cookie` header that no script can read. */
export const writeCookie = ({ kept, value, seconds }: NewCookie, address: URL) =>
  [
    `${cookieName(kept, address)}=${value ?? ""}`,
    `Max-Age=${value === null ? 0 : seconds}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    ...(isLocal(address) ? [] : ["Secure"]),
  ].join("; ");

export function readCookie(headers: Headers, kept: Kept, address: URL) {
  const start = `${cookieName(kept, address)}=`;
  const cookies = (headers.get("Cookie") ?? "").split(";").map((cookie) => cookie.trim());
  return cookies.find((cookie) => cookie.startsWith(start))?.slice(start.length) || null;
}
