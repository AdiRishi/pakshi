import { dayOf } from "@repo/definition/values";
import { CommandPalette, useFormat, type PaletteGroup } from "@repo/ui";
import { useNavigate, type LinkProps } from "@tanstack/react-router";
import { Settings2, UserPlus } from "lucide-react";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useSettingsPages } from "../settings/pages.ts";
import { useCan } from "./me.ts";
import {
  linkTo,
  linkToBegin,
  useBeginnings,
  useMenuItems,
  useNewOne,
  type MenuItem,
} from "./menu.tsx";
import { linkToPlace } from "./places.ts";
import { useSite } from "./site.ts";
import { words } from "./words.ts";

/** Finds a page, a person, an order, a payment, or an entry of any collection, from everywhere. */
export function Search() {
  const { goTo, begin, named, untitled, menu } = useWords(words);
  const { day } = useFormat();
  const items = useMenuItems();
  const newOne = useNewOne();
  const beginnings = useBeginnings();
  const settings = useSettingsPages();
  const site = useSite();
  const mayAdd = useCan()("people.edit") && site.accounts !== null && site.accounts.join !== "app";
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
                label: title || untitled,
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
        mayAdd
          ? (name) => ({
              label: begin,
              items: [
                {
                  id: "new-person",
                  label: named(newOne("people"), name),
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
              label:
                item.replacement && item.replacement.label !== item.label
                  ? `${item.label} · ${item.replacement.label}`
                  : item.label,
              icon: <item.icon aria-hidden />,
              onAction: () => go(linkTo(item)),
            })),
            ...settings.map(({ page, label, link }) => ({
              id: `settings ${page}`,
              label,
              hint: menu.settings,
              icon: <Settings2 aria-hidden />,
              onAction: () => go(link),
            })),
          ],
        },
        {
          label: begin,
          items: beginnings.map((one) => ({
            id: `begin ${one.id}`,
            label: one.label,
            icon: <one.icon aria-hidden />,
            onAction: () => go(linkToBegin(one)),
          })),
        },
      ]}
    />
  );
}

const idOf = ({ link: { to, params } }: MenuItem) => JSON.stringify([to, params]);
