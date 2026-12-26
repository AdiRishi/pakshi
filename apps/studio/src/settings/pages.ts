import type { LinkProps } from "@tanstack/react-router";

import { useWords } from "../i18n/words.ts";
import { useCan } from "../shell/me.ts";
import type { PageContext } from "../shell/menu.tsx";
import { useSite } from "../shell/site.ts";
import { words } from "./words.ts";

/** Who may open which page of Settings, in the order of its index. */
export const isPageHere = {
  // How the business is paid is the owner's.
  payments: ({ site, can }: PageContext) => site.payments && can("settings.edit"),
  invoices: ({ site, can }: PageContext) => site.invoices && can("settings.edit"),
  delivery: ({ site, can }: PageContext) => site.shop !== null && can("settings.edit"),
  emails: ({ can }: PageContext) => can("settings.edit") || can("staff.edit"),
  team: ({ can }: PageContext) => can("staff.edit"),
  roles: ({ can }: PageContext) => can("staff.edit"),
  website: ({ can }: PageContext) => can("settings.edit"),
  activity: ({ can }: PageContext) => can("activity.read"),
};
type SettingsPage = keyof typeof isPageHere;

const links = {
  payments: { to: "/settings/payments" },
  invoices: { to: "/settings/invoices" },
  delivery: { to: "/settings/delivery" },
  emails: { to: "/settings/emails" },
  team: { to: "/settings/team" },
  roles: { to: "/settings/roles" },
  website: { to: "/settings/website" },
  activity: { to: "/settings/activity" },
} as const satisfies Record<SettingsPage, LinkProps>;
const all: readonly SettingsPage[] = [
  "payments",
  "invoices",
  "delivery",
  "emails",
  "team",
  "roles",
  "activity",
  "website",
];

export const hasSettings = (context: PageContext) => all.some((page) => isPageHere[page](context));

/** Those that this person may open. */
export function useSettingsPages() {
  const { pages } = useWords(words);
  const site = useSite();
  const can = useCan();
  return all
    .filter((page) => isPageHere[page]({ site, can }))
    .map((page) => ({ page, label: pages[page], link: links[page] }));
}
