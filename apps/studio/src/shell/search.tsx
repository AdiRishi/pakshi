import { dayOf } from "@repo/definition/values";
import { CommandPalette, useFormat, type PaletteGroup } from "@repo/ui";
import { useNavigate, type LinkProps } from "@tanstack/react-router";
import { Settings2, UserPlus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useSettingsPages } from "../settings/pages.ts";
import { linkTo, useMenuItems, type MenuItem } from "./menu.tsx";
import { linkToPlace } from "./places.ts";
import { useSite } from "./site.ts";
import { words } from "./words.ts";

/** Finds a page, a person, an order, a payment, or an entry of any collection, from everywhere. */
export function Search() {
  const { t } = useTranslation("start");
  const { goTo, begin, newPerson, newPersonNamed } = useWords(words);
  const { day } = useFormat();
  const items = useMenuItems();
  const settings = useSettingsPages();
  const site = useSite();
  const { accounts } = site;
  const navigate = useNavigate();
  const go = (to: LinkProps) => navigate(to);

  async function search(text: string, options: { signal: AbortSignal }): Promise<PaletteGroup[]> {
    const words = text.trim();
    if (words.length < 2) return [];
    const parts = await api.call("find.everything", { words }, options);
    return parts.map(({ label, items, hasFailed }) => ({
      label,
      hasFailed,
      items: items.flatMap(({ title, hint, at, opens }) => {
        const link = linkToPlace(opens, site);
        // The day tells the orders of one buyer apart.
        const about = [at !== null && day(dayOf(at, site.timeZone)), hint]
          .filter(Boolean)
          .join(", ");
        return link
          ? [
              {
                id: JSON.stringify([opens, title, hint]),
                label: title || t("common.untitled"),
                ...(about && { hint: about }),
                onAction: () => go(link),
              },
            ]
          : [];
      }),
    }));
  }

  return (
    <CommandPalette
      search={search}
      onNothing={
        accounts
          ? (name) => ({
              label: begin,
              items: [
                {
                  id: "new-person",
                  label: newPersonNamed(name),
                  icon: <UserPlus aria-hidden />,
                  onAction: () => go({ to: "/people/new", search: { name } }),
                },
              ],
            })
          : undefined
      }
      groups={[
        {
          label: goTo,
          items: [
            ...items.map((item) => ({
              id: idOf(item),
              label: item.label,
              icon: <item.icon aria-hidden />,
              onAction: () => go(linkTo(item)),
            })),
            ...settings.map(({ page, label, link }) => ({
              id: `settings ${page}`,
              label,
              hint: t("menu.settings"),
              icon: <Settings2 aria-hidden />,
              onAction: () => go(link),
            })),
          ],
        },
        ...(accounts
          ? [
              {
                label: begin,
                items: [
                  {
                    id: "new-person",
                    label: newPerson,
                    icon: <UserPlus aria-hidden />,
                    onAction: () => go({ to: "/people/new" }),
                  },
                ],
              },
            ]
          : []),
      ]}
    />
  );
}

const idOf = ({ link: { to, params } }: MenuItem) => JSON.stringify([to, params]);
