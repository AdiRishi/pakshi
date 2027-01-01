import { readVisitorCookie } from "@repo/definition/wire";
import type { Visitor } from "@repo/module/runtime";

/** Who asks for something under `/pakshi/`, from the cookies that the site passes on. */
export function readVisitor({ headers, url }: Request): Visitor {
  const address = new URL(url);
  const analytics = readVisitorCookie(headers, "analytics", address);
  return {
    ...(analytics && { analytics }),
    session: readVisitorCookie(headers, "session", address),
    guest: readVisitorCookie(headers, "guest", address),
    preview: readVisitorCookie(headers, "preview", address),
    address: headers.get("CF-Connecting-IP"),
  };
}
