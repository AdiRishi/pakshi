import type { SiteDefinition } from "@repo/definition";
import { chooseLanguage, languageInAddress, offline } from "@repo/definition/texts";
import { pageHeader } from "@repo/definition/wire";

/**
 * The page that a visitor is on, as a path. A server function has an address of its own, and the
 * browser says which page called it.
 */
export function pageOf({ url, headers }: Request) {
  const { origin, pathname, search } = new URL(url);
  if (headers.get("x-tsr-serverfn") !== "true") return pathname + search;
  const from = headers.get(pageHeader) ?? headers.get("Referer");
  if (!from || !URL.canParse(from)) return "/";
  const page = new URL(from);
  return page.origin === origin ? page.pathname + page.search : "/";
}

/** Whether a browser asks for a page itself, and not one of the scripts on it for data. */
export const isPage = ({ method, headers }: Request) =>
  method === "GET" && headers.get("Accept")?.includes("text/html") === true;

/**
 * The languages that a page is read in, as a browser writes them. It is the one in its address, or else
 * those of the visitor.
 */
export const languagesReadBy = (
  { url, headers }: Request,
  page: string,
  { languages }: { readonly languages: readonly string[] },
) =>
  languageInAddress(new URL(new URL(url).origin + page), languages) ??
  headers.get("Accept-Language") ??
  "";

/** What a visitor can still read when the Runtime cannot answer. */
export const offlineFor = (request: Request, site: Pick<SiteDefinition, "languages" | "texts">) =>
  offline.in(chooseLanguage(languagesReadBy(request, pageOf(request), site), site));

/** Neither search engines nor other sites get to know an address that opens something private. */
export function keepPrivate(response: Response) {
  const answer = new Response(response.body, response);
  answer.headers.set("Cache-Control", "no-store");
  answer.headers.set("Referrer-Policy", "same-origin");
  answer.headers.set("X-Robots-Tag", "noindex");
  return answer;
}
