import { dayOf, describeThing } from "@repo/definition/values";
import { CommandPalette, useFormat, type PaletteGroup } from "@repo/ui";
import { useNavigate, type LinkProps } from "@tanstack/react-router";
import { UserPlus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { nameOfPerson } from "../people/data.ts";
import { useMe } from "./me.ts";
import { linkTo, useMenuItems, type MenuItem } from "./menu.tsx";
import { useSite, type Collection } from "./site.ts";
import { words } from "./words.ts";

/** What somebody can find in one part of the site. */
interface Found {
  readonly id: string;
  readonly label: string;
  readonly hint?: string | undefined;
  readonly to: LinkProps;
}

/** Enough to see whether it is there. The list itself has the rest. */
const most = 5;

/** Finds a page, a person, an order, a payment, or an entry of any collection, from everywhere. */
export function Search() {
  const { t } = useTranslation("start");
  const { goTo, begin, newPerson, newPersonNamed } = useWords(words);
  const { day } = useFormat();
  const items = useMenuItems();
  const { collections, accounts, payments, shop, languages, timeZone } = useSite();
  const { areas } = useMe();
  const navigate = useNavigate();
  const [language] = languages;

  // What tells the orders of one buyer apart.
  const dayOfTime = (time: number) => day(dayOf(time, timeZone));
  const go = (to: LinkProps) => navigate(to);

  async function search(text: string): Promise<PaletteGroup[]> {
    const inside = async (label: string, find: () => Promise<readonly Found[]>) => ({
      label,
      items: (await find()).slice(0, most).map(({ id, label: title, hint, to }) => ({
        id: `${label} ${id}`,
        label: title || t("common.untitled"),
        ...(hint && { hint }),
        onAction: () => go(to),
      })),
    });
    const asked = [
      ...(accounts ? [inside(t("menu.people"), () => findPeople(text))] : []),
      ...(shop && areas.includes("records")
        ? [inside(t("menu.orders"), () => findOrders(text, dayOfTime))]
        : []),
      ...collections
        .filter(({ made }) => made !== "single")
        .map((collection) =>
          inside(collection.label, () => findEntries(collection, text, language)),
        ),
      ...(payments ? [inside(t("menu.payments"), () => findPayments(text))] : []),
    ];
    const answers = await Promise.allSettled(asked);
    const found = answers.flatMap((answer) =>
      answer.status === "fulfilled" ? [answer.value] : [],
    );
    const [failed] = answers.flatMap((answer) =>
      answer.status === "rejected" ? [answer.reason] : [],
    );
    // One part that doesn't answer must not hide what the others found.
    if (!found.length && failed) throw failed;
    return found;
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
          items: items.map((item) => ({
            id: idOf(item),
            label: item.label,
            icon: <item.icon aria-hidden />,
            onAction: () => go(linkTo(item)),
          })),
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

async function findPeople(search: string): Promise<Found[]> {
  const { items } = await api.call("accounts.list", { search, cursor: null });
  return items.map((person) => ({
    id: person.id,
    label: nameOfPerson(person),
    hint: person.name ? person.email : undefined,
    to: { to: "/people/$id", params: { id: person.id } },
  }));
}

async function findOrders(search: string, dayOfTime: (time: number) => string): Promise<Found[]> {
  const { items } = await api.call("shop.orders", { status: null, search, cursor: null });
  return items.map(({ id, number, buyer, things: [first], paidAt }) => ({
    id,
    label: [number, buyer.name ?? buyer.email].filter(Boolean).join(" "),
    hint: [dayOfTime(paidAt), first && describeThing(first)].filter(Boolean).join(", "),
    to: { to: "/shop/orders/$id", params: { id } },
  }));
}

async function findPayments(search: string): Promise<Found[]> {
  const { items } = await api.call("money.payments", { show: "all", search, cursor: null });
  return items.map(({ id, title, buyer }) => ({
    id,
    label: title,
    hint: buyer.name ?? buyer.email ?? undefined,
    to: { to: "/payments/$id", params: { id } },
  }));
}

async function findEntries(
  { name: collection, made }: Collection,
  search: string,
  language: string,
): Promise<Found[]> {
  const asked = { collection, search, where: {}, orderBy: [], limit: most, cursor: null };
  if (made === "content") {
    const { items } = await api.call("content.list", { ...asked, language, show: "all" });
    return items.map(({ id, title }) => ({
      id,
      label: title,
      to: { to: "/content/$collection/$id", params: { collection, id } },
    }));
  }
  const { items } = await api.call("records.list", { ...asked, show: "all" });
  return items.map(({ id, title }) => ({
    id,
    label: title,
    to:
      made === "form"
        ? { to: "/messages/$form/$id", params: { form: collection, id } }
        : { to: "/records/$collection/$id", params: { collection, id } },
  }));
}
