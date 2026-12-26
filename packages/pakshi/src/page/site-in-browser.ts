/** What components in the browser need to know of the site, which the server says once in the page. */
export interface SiteInPage {
  readonly languages: readonly [string, ...string[]];
  readonly timeZone: string;
}

let known: SiteInPage | undefined;

export function keepSite({ languages, timeZone }: SiteInPage) {
  known = { languages, timeZone };
}
export const siteInBrowser = () => known;
