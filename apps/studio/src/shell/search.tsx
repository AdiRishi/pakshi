import { dayOf, describeThing } from "@repo/definition/values";
import { CommandPalette, useFormat, type PaletteGroup } from "@repo/ui";
import { useNavigate, type LinkProps } from "@tanstack/react-router";
import { Settings2, UserPlus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { nameOfPerson } from "../people/data.ts";
import { useSettingsPages } from "../settings/pages.ts";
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

interface Options {
  readonly signal: AbortSignal;
}
type Find = (text: string, options: Options) => Promise<readonly Found[]>;
/** One list of the site, such as its people. */
interface Part {
  readonly label: string;
  readonly find: Find;
}

/** Enough to see whether it is there. The list itself has the rest. */
const most = 5;

/** Finds a page, a person, an order, a payment, or an entry of any collection, from everywhere. */
export function Search() {
  const { t } = useTranslation("start");
  const { goTo, begin, newPerson, newPersonNamed } = useWords(words);
  const { day } = useFormat();
  const items = useMenuItems();
  const settings = useSettingsPages();
  const { collections, accounts, payments, shop, languages, timeZone } = useSite();
  const { areas } = useMe();
  const navigate = useNavigate();
  const [language] = languages;

  // What tells the orders of one buyer apart.
  const dayOfTime = (time: number) => day(dayOf(time, timeZone));
  const go = (to: LinkProps) => navigate(to);

  async function search(text: string, { signal }: Options): Promise<PaletteGroup[]> {
    const parts: readonly Part[] = [
      ...(accounts ? [{ label: t("menu.people"), find: findPeople }] : []),
      ...(shop && areas.includes("records")
        ? [{ label: t("menu.orders"), find: findOrders(dayOfTime) }]
        : []),
      ...collections
        .filter(({ made }) => made !== "single")
        .map((collection) => ({
          label: collection.label,
          find: findEntries(collection, language),
        })),
      ...(payments ? [{ label: t("menu.payments"), find: findPayments }] : []),
    ];
    const answers = await Promise.allSettled(parts.map(({ find }) => find(text, { signal })));
    const [failed] = answers.flatMap((answer) =>
      answer.status === "rejected" ? [answer.reason] : [],
    );
    if (failed && answers.every(({ status }) => status === "rejected")) throw failed;
    // One part that doesn't answer must not hide what the others found, nor that it is missing.
    return parts.map(({ label }, at) => {
      const answer = answers[at];
      if (answer?.status !== "fulfilled") return { label, items: [], hasFailed: true };
      return {
        label,
        items: answer.value.slice(0, most).map(({ id, label: title, hint, to }) => ({
          id: `${label} ${id}`,
          label: title || t("common.untitled"),
          ...(hint && { hint }),
          onAction: () => go(to),
        })),
      };
    });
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

const findPeople: Find = async (search, options) => {
  const { items } = await api.call("accounts.list", { search, cursor: null }, options);
  return items.map((person) => ({
    id: person.id,
    label: nameOfPerson(person),
    hint: person.name ? person.email : undefined,
    to: { to: "/people/$id", params: { id: person.id } },
  }));
};

const findOrders =
  (dayOfTime: (time: number) => string): Find =>
  async (search, options) => {
    const { items } = await api.call(
      "shop.orders",
      { status: null, search, cursor: null },
      options,
    );
    return items.map(({ id, number, buyer, things: [first], paidAt }) => ({
      id,
      label: [number, buyer.name ?? buyer.email].filter(Boolean).join(" "),
      hint: [dayOfTime(paidAt), first && describeThing(first)].filter(Boolean).join(", "),
      to: { to: "/shop/orders/$id", params: { id } },
    }));
  };

const findPayments: Find = async (search, options) => {
  const input = { show: "all", search, cursor: null } as const;
  const { items } = await api.call("money.payments", input, options);
  return items.map(({ id, title, buyer }) => ({
    id,
    label: title,
    hint: buyer.name ?? buyer.email ?? undefined,
    to: { to: "/payments/$id", params: { id } },
  }));
};

const findEntries =
  ({ name: collection, made }: Collection, language: string): Find =>
  async (search, options) => {
    const asked = { collection, search, where: {}, orderBy: [], limit: most, cursor: null };
    if (made === "content") {
      const { items } = await api.call(
        "content.list",
        { ...asked, language, show: "all" },
        options,
      );
      return items.map(({ id, title }) => ({
        id,
        label: title,
        to: { to: "/content/$collection/$id", params: { collection, id } },
      }));
    }
    const { items } = await api.call("records.list", { ...asked, show: "all" }, options);
    return items.map(({ id, title }) => ({
      id,
      label: title,
      to:
        made === "form"
          ? { to: "/messages/$form/$id", params: { form: collection, id } }
          : { to: "/records/$collection/$id", params: { collection, id } },
    }));
  };
