import { createContext, use } from "react";

import { ask, type Answer } from "../api.ts";
import type { Clock } from "../format/clock.ts";
import { useLanguageName, useLocale } from "../i18n/index.ts";

/** It only changes with a deployment, which this page then doesn't know about until it reloads. */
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

/** A British school writes its dates the British way, also in a browser that came with American ones. */
export function useClock(): Clock {
  const { timeZone, languages } = useSite();
  const own = useLocale();
  const [language] = own.split("-");
  const locale = languages.find((tag) => tag.startsWith(`${language}-`)) ?? own;
  return { locale, timeZone };
}

/** Gives a function that names the languages of the site for this reader. */
export const useSiteLanguageName = () => useLanguageName(useSite().languages);

/** Undefined for a collection that isn't there, or that this person doesn't see. */
export const useCollection = (name: string): Collection | undefined =>
  useSite().collections.find((collection) => collection.name === name);

export const isContent = ({ made }: Pick<Collection, "made">) =>
  made === "content" || made === "single";
