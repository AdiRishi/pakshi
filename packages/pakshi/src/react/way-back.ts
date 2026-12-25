/**
 * The page of this site that somebody came from, to bring them back to it. It is the first page if
 * they came from elsewhere, from Pakshi's own pages or from the page that they are on.
 */
export function wayBack(from: string | null | undefined, here: string) {
  const page = URL.parse(from ?? "", here);
  const { origin, pathname } = new URL(here);
  if (!from || page?.origin !== origin) return "/";
  if (page.pathname === pathname || page.pathname.startsWith("/pakshi/")) return "/";
  return page.pathname + page.search;
}
