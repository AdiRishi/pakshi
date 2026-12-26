import type { AnyRouter } from "@tanstack/react-router";

/** Only a published address or a language of the site can stand in for a parameter. */
export function pageName(
  router: AnyRouter,
  languages: readonly string[],
  path: string | undefined,
  hasEntry: boolean,
) {
  const page = router.state.matches.at(-1);
  if (!page || !path) return undefined;
  if (hasEntry) return path;
  const pattern: string = page.fullPath;
  const language = languages.find((one) => path === "/" + one || path.startsWith("/" + one + "/"));
  return pattern
    .split("/")
    .map((part) => {
      if (part === "$language" && language) return language;
      return part.includes("$") ? "…" : part;
    })
    .join("/")
    .replace(/(?<=.)\/$/u, "");
}
