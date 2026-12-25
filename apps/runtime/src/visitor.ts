import type { Visitor } from "@repo/runtime";

/** On `http://localhost` a browser refuses the prefix. */
const cookie = (cookies: string, name: string) =>
  new RegExp(`(?:^|;\\s*)(?:__Host-)?pakshi-${name}=([^;]+)`, "u").exec(cookies)?.[1] ?? null;

/** Who asks for something under `/pakshi/`, from the cookies that the site passes on. */
export function readVisitor(headers: Headers): Visitor {
  const cookies = headers.get("Cookie") ?? "";
  return {
    session: cookie(cookies, "session"),
    guest: cookie(cookies, "guest"),
    preview: cookie(cookies, "preview"),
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
    preview: visitor.preview,
    address: visitor.address,
    get guest() {
      read ||= visitor.guest !== null;
      return visitor.guest;
    },
  };
  return { seen, wasRemembered: () => read };
}
