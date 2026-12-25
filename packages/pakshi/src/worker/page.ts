/**
 * The page that a visitor is on, as a path. A server function has an address of its own, and the
 * browser says which page called it.
 */
export function pageOf({ url, headers }: Request) {
  const { origin, pathname, search } = new URL(url);
  if (headers.get("x-tsr-serverfn") !== "true") return pathname + search;
  const from = headers.get("Referer");
  if (!from || !URL.canParse(from)) return "/";
  const page = new URL(from);
  return page.origin === origin ? page.pathname + page.search : "/";
}
