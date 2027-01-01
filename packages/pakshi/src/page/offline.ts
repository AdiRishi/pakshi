import { languageOfPage, offline, readerOf } from "@repo/definition/texts";

import { siteInBrowser } from "./site-in-browser.ts";

export function inLanguageOfPage() {
  const site = siteInBrowser();
  const reader = site
    ? languageOfPage(location, navigator.languages.join(), site)
    : readerOf(document.documentElement.lang || "en", {});
  return offline.in(reader);
}

export const connectionBroke = () => inLanguageOfPage()("broke");
export const signInTab = () => inLanguageOfPage()("signInTab");
export const formMissing = () => inLanguageOfPage()("formMissing");
