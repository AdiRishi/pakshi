/**
 * The language that the address of a page names, as in "/hi/courses" or "?language=hi". A word further
 * back is none, such as that of the article "/news/no". A page that leads back, such as
 * "/sign-in?returnTo=/hi/courses", has that of the page that it leads back to.
 */
export function languageInAddress(
  { pathname, search }: Pick<URL, "pathname" | "search">,
  languages: readonly string[],
): string | undefined {
  const [, first] = pathname.split("/");
  const words = new URLSearchParams(search);
  const asked = words.get("language");
  const own =
    languages.find((language) => language === first) ??
    languages.find((language) => language === asked);
  if (own !== undefined) return own;
  const back = words.get("returnTo");
  const page = back === null ? null : URL.parse(back, "https://site.example");
  return page ? languageInAddress(page, languages) : undefined;
}
