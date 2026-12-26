import { isSameEverywhere } from "@repo/definition";
import type { LinkProps } from "@tanstack/react-router";

import { useWords } from "../i18n/words.ts";
import { usePageContext, type PageContext } from "../shell/menu.tsx";
import type { Site } from "../shell/site.ts";
import { words } from "./words.ts";

/** The content that says something else in each language. */
export const translatedIn = ({ collections }: Pick<Site, "collections">) =>
  collections.filter(
    (one) => (one.made === "content" || one.made === "single") && !isSameEverywhere(one),
  );

/** Who may open which page of Settings, in the order of its index. */
export const isPageHere = {
  invoices: ({ site, can }: PageContext) => site.invoices && can("settings.edit"),
  connections: ({ can }: PageContext) => can("settings.edit"),
  languages: ({ site, can }: PageContext) =>
    site.languages.length > 1 && can("website.read") && translatedIn(site).length > 0,
  delivery: ({ site, can }: PageContext) => site.shop !== null && can("settings.edit"),
  ways: ({ site, can }: PageContext) => site.shop !== null && can("settings.edit"),
  tax: ({ site, can }: PageContext) => site.shop !== null && can("settings.edit"),
  apps: ({ site }: PageContext) => site.webhooks,
  emails: ({ can }: PageContext) => can("settings.edit") || can("staff.edit"),
  team: ({ can }: PageContext) => can("staff.edit"),
  roles: ({ can }: PageContext) => can("staff.edit"),
  website: ({ can }: PageContext) => can("settings.edit"),
  activity: ({ can }: PageContext) => can("activity.read"),
};
type SettingsPage = keyof typeof isPageHere;

const links = {
  connections: { to: "/settings/connections" },
  languages: { to: "/settings/languages" },
  invoices: { to: "/settings/invoices" },
  delivery: { to: "/settings/delivery" },
  ways: { to: "/settings/ways" },
  tax: { to: "/settings/tax" },
  apps: { to: "/settings/apps" },
  emails: { to: "/settings/emails" },
  team: { to: "/settings/team" },
  roles: { to: "/settings/roles" },
  website: { to: "/settings/website" },
  activity: { to: "/settings/activity" },
} as const satisfies Record<SettingsPage, LinkProps>;
const all: readonly SettingsPage[] = [
  "invoices",
  "tax",
  "delivery",
  "ways",
  "emails",
  "languages",
  "connections",
  "apps",
  "team",
  "roles",
  "activity",
  "website",
];

export const hasSettings = (context: PageContext) => all.some((page) => isPageHere[page](context));

/** Those that this person may open. */
export function useSettingsPages() {
  const { pages } = useWords(words);
  const context = usePageContext();
  return all
    .filter((page) => isPageHere[page](context))
    .map((page) => ({ page, label: pages[page], link: links[page] }));
}
