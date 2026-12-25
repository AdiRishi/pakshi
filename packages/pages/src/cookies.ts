import { isPlainLocalhost, visitorCookieName, type VisitorCookie } from "@repo/definition";

export interface NewCookie {
  readonly kept: VisitorCookie;
  /** Letters, digits and hyphens. Nothing removes the cookie. */
  readonly value: string | null;
  readonly seconds: number;
}

/** Writes a `Set-Cookie` header that no script can read. */
export const writeCookie = ({ kept, value, seconds }: NewCookie, address: URL) =>
  [
    `${visitorCookieName(kept, address)}=${value ?? ""}`,
    `Max-Age=${value === null ? 0 : seconds}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    ...(isPlainLocalhost(address) ? [] : ["Secure"]),
  ].join("; ");
