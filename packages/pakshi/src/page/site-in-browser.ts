import type { SiteTexts } from "@repo/definition/texts";

/** What components in the browser need to know of the site, which the server says once in the page. */
export interface SiteInPage {
  readonly languages: readonly [string, ...string[]];
  readonly timeZone: string;
  readonly texts: SiteTexts;
}

let known: SiteInPage | undefined;

export function keepSite(site: SiteInPage) {
  known = site;
}
export const siteInBrowser = () => known;
