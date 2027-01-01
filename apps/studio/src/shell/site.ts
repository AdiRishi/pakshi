import { localeFor, dayOf } from "@repo/definition/time";
import { useNow } from "@repo/ui";
import { createContext, use } from "react";

import { ask, type Answer } from "../api.ts";
import { useLanguageName, useLocale } from "../i18n/index.ts";

/** The Runtime filters this for the signed-in role. A refusal or a local rebuild refreshes it. */
export const siteQuery = { ...ask("studio.open", {}), staleTime: Infinity };
export type Site = Answer<"studio.open">;
export type Collection = Site["collections"][number];
export type Action = Collection["actions"][number];
export type Report = Site["reports"][number];

const Opened = createContext<Site | undefined>(undefined);
export const SiteProvider = Opened.Provider;

export function useSite() {
  const site = use(Opened);
  if (!site) throw new Error("Only pages inside the shell know the site.");
  return site;
}

export function useClock() {
  const { timeZone, languages } = useSite();
  return { locale: localeFor(useLocale(), languages), timeZone, today: dayOf(useNow(), timeZone) };
}

/** Gives a function that names the languages of the site for this reader. */
export const useSiteLanguageName = () => useLanguageName(useSite().languages);

/** Undefined for a collection that isn't there, or that this person doesn't see. */
export const useCollection = (name: string): Collection | undefined =>
  useSite().collections.find((collection) => collection.name === name);
