import type { Context, Visitor } from "./context.ts";

type Kept = "session" | "guest" | "preview";

/** Browsers only accept the `__Host-` prefix and `Secure` with HTTPS, which localhost doesn't have. */
const isLocal = ({ protocol, hostname }: URL) => protocol === "http:" && hostname === "localhost";

const cookieName = (kept: Kept, address: URL) =>
  `${isLocal(address) ? "" : "__Host-"}pakshi-${kept}`;

function readCookie({ headers, url }: Request, kept: Kept) {
  const start = `${cookieName(kept, new URL(url))}=`;
  const cookies = (headers.get("Cookie") ?? "").split(";").map((cookie) => cookie.trim());
  return cookies.find((cookie) => cookie.startsWith(start))?.slice(start.length) || null;
}

/** A browser that Pakshi doesn't know gets a new ID, which it only keeps if `rememberGuest` runs. */
export const visitorOf = (request: Request): Visitor => ({
  session: readCookie(request, "session"),
  guest: readCookie(request, "guest") ?? crypto.randomUUID(),
  preview: readCookie(request, "preview"),
  address: request.headers.get("CF-Connecting-IP"),
});

const oneYear = 365 * 24 * 60 * 60;

/**
 * Gives the browser its ID once the Runtime has kept something under it, such as a cart. A visitor
 * who only reads gets no cookie.
 */
export function rememberGuest({ visitor, origin, guestIsUsed }: Context, response: Response) {
  if (!visitor?.guest || !guestIsUsed) return response;
  const address = new URL(origin);
  const secure = isLocal(address) ? "" : "; Secure";
  // The answer to a redirect can't be changed, but its copy can.
  const answer = new Response(response.body, response);
  answer.headers.append(
    "Set-Cookie",
    `${cookieName("guest", address)}=${visitor.guest}; Max-Age=${oneYear}; Path=/; HttpOnly; SameSite=Lax${secure}`,
  );
  return answer;
}
