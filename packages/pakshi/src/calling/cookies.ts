import { isPlainLocalhost, readVisitorCookie, visitorCookieName } from "@repo/definition/wire";

import type { Context, Visitor } from "./context.ts";

/** A browser that Pakshi doesn't know gets a new ID, which it only keeps if `rememberGuest` runs. */
export function visitorOf({ headers, url }: Request): Visitor {
  const address = new URL(url);
  return {
    session: readVisitorCookie(headers, "session", address),
    guest: readVisitorCookie(headers, "guest", address) ?? crypto.randomUUID(),
    preview: readVisitorCookie(headers, "preview", address),
    address: headers.get("CF-Connecting-IP"),
  };
}

const oneYear = 365 * 24 * 60 * 60;

/**
 * Gives the browser its ID once the Runtime has kept something under it, such as a cart. A visitor
 * who only reads gets no cookie.
 */
export function rememberGuest({ visitor, origin, guestIsUsed }: Context, response: Response) {
  if (!visitor?.guest || !guestIsUsed) return response;
  const address = new URL(origin);
  const secure = isPlainLocalhost(address) ? "" : "; Secure";
  // The answer to a redirect can't be changed, but its copy can.
  const answer = new Response(response.body, response);
  answer.headers.append(
    "Set-Cookie",
    `${visitorCookieName("guest", address)}=${visitor.guest}; Max-Age=${oneYear}; Path=/; HttpOnly; SameSite=Lax${secure}`,
  );
  return answer;
}
