import type { LinkProps } from "@tanstack/react-router";

import { useWords } from "../i18n/words.ts";
import { useMe } from "../shell/me.ts";
import type { PageContext } from "../shell/menu.tsx";
import { useSite } from "../shell/site.ts";
import { words } from "./words.ts";

/** Who may open which page of Settings, in the order of its index. */
export const isPageHere = {
  // How the business is paid is the owner's.
  payments: ({ site, areas }: PageContext) => site.payments && areas.includes("settings"),
  delivery: ({ site, areas }: PageContext) => site.shop !== null && areas.includes("money"),
  emails: ({ areas }: PageContext) => areas.includes("team"),
  team: ({ areas }: PageContext) => areas.includes("team"),
  website: ({ areas }: PageContext) => areas.includes("settings"),
};
type SettingsPage = keyof typeof isPageHere;

const links = {
  payments: { to: "/settings/payments" },
  delivery: { to: "/settings/delivery" },
  emails: { to: "/settings/emails" },
  team: { to: "/team" },
  website: { to: "/settings/website" },
} as const satisfies Record<SettingsPage, LinkProps>;
const all: readonly SettingsPage[] = ["payments", "delivery", "emails", "team", "website"];

export const hasSettings = (context: PageContext) => all.some((page) => isPageHere[page](context));

/** Those that this person may open. */
export function useSettingsPages() {
  const { pages } = useWords(words);
  const site = useSite();
  const { areas } = useMe();
  return all
    .filter((page) => isPageHere[page]({ site, areas }))
    .map((page) => ({ page, label: pages[page], link: links[page] }));
}
