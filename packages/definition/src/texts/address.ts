/**
 * The language that the address of a page names, as in "/hi/courses" or "?language=hi". A word further
 * back is none, such as that of the article "/news/no".
 */
export function languageInAddress(
  { pathname, search }: Pick<URL, "pathname" | "search">,
  languages: readonly string[],
) {
  const [, first] = pathname.split("/");
  const asked = new URLSearchParams(search).get("language");
  return (
    languages.find((language) => language === first) ??
    languages.find((language) => language === asked)
  );
}
