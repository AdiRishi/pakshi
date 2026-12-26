import { isPlainLocalhost, readVisitorCookie, visitorCookieName } from "@repo/definition/wire";

import { type Context, originOf, type Visitor } from "./context.ts";

/** For the browser of the visitor. */
export interface NewCookie {
  readonly kept: "guest" | "waiting" | "done" | "session" | "signing-in";
  /** `null` takes it away. */
  readonly value: string | null;
  readonly seconds: number;
}

/** A browser that Pakshi doesn't know gets a new ID, which it only keeps if `leaveCookies` gives it one. */
export function visitorOf({ headers, url }: Request): Visitor {
  const address = new URL(url);
  return {
    session: readVisitorCookie(headers, "session", address),
    guest: readVisitorCookie(headers, "guest", address) ?? crypto.randomUUID(),
    preview: readVisitorCookie(headers, "preview", address),
    address: headers.get("CF-Connecting-IP"),
  };
}

export const readCookie = (
  { headers, url }: Request,
  kept: "last" | "done" | "waiting" | "signing-in",
) => readVisitorCookie(headers, kept, new URL(url));

/** How far this browser is with a sign-in. */
export const signInOf = (request: Request) => ({
  lastAccount: readCookie(request, "last"),
  signingIn: readCookie(request, "signing-in"),
  waiting: readCookie(request, "waiting"),
});

const oneYear = 365 * 24 * 60 * 60;

/**
 * Gives the browser the new cookies. It gets its ID once the Runtime has kept something under that, such
 * as a cart. A visitor who only reads gets none.
 */
export function leaveCookies(context: Context, response: Response) {
  const { visitor, guestIsUsed, newCookies } = context;
  const guest: readonly NewCookie[] =
    visitor?.guest && guestIsUsed
      ? [{ kept: "guest", value: visitor.guest, seconds: oneYear }]
      : [];
  const all = [...guest, ...newCookies];
  if (!all.length) return response;
  const address = new URL(originOf(context));
  const secure = isPlainLocalhost(address) ? "" : "; Secure";
  // The answer to a redirect can't be changed, but its copy can.
  const answer = new Response(response.body, response);
  if (newCookies.length) answer.headers.set("Cache-Control", "no-store");
  const write = ({ kept, value, seconds }: NewCookie) =>
    `${visitorCookieName(kept, address)}=${value ?? ""}; Max-Age=${value === null ? 0 : seconds}; Path=/; HttpOnly; SameSite=Lax${secure}`;
  for (const cookie of all)
    answer.headers.append("Set-Cookie", typeof cookie === "string" ? cookie : write(cookie));
  return answer;
}
