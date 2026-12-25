import { isPlainLocalhost, visitorCookieName, type VisitorCookie } from "@repo/definition/wire";

export interface NewCookie {
  readonly kept: VisitorCookie;
  /** Letters, digits and hyphens. Nothing removes the cookie. */
  readonly value: string | null;
  readonly seconds: number;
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
    `Max-Age=${value === null ? 0 : seconds}`,
    "Path=/",
    "HttpOnly",
    ...(inFrame ? ["SameSite=None", "Partitioned"] : ["SameSite=Lax"]),
    ...(isPlainLocalhost(address) && !inFrame ? [] : ["Secure"]),
  ].join("; ");
