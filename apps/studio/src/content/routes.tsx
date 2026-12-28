import { isOfShop } from "@repo/definition";
import { createRoute, getRouteApi } from "@tanstack/react-router";
import { FileText, Languages, LayoutList, PanelTop, Plus } from "lucide-react";
import * as z from "zod/mini";

import { readAddress } from "../lists/address.ts";
import { NotFound } from "../shell/not-found.tsx";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";
import { useCollection, type Collection } from "../shell/site.ts";

const EntriesPage = lazyPage(() => import("./list-page.tsx"), "EntriesPage");
const HistoryPage = lazyPage(() => import("./history-page.tsx"), "HistoryPage");
const EntryPage = lazyPage(() => import("./entry-page.tsx"), "EntryPage");

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/content/$collection",
  staticData: {
    menu: ({ site }) =>
      [
        ...site.collections.filter(({ made }) => made === "single"),
        ...site.collections.filter(({ made, name }) => made === "content" && !isOfShop(name)),
      ].map(({ name, label, made }) => ({
        part: "website",
        label,
        icon: made === "single" ? PanelTop : FileText,
        link: { to: "/content/$collection", params: { collection: name } },
      })),
    beginnings: ({ site, newOne }) =>
      site.collections
        .filter(({ made, can }) => made === "content" && can.create)
        .map(({ name, label }) => ({
          id: `in ${name}`,
          label: newOne({ name, label }),
          icon: Plus,
          link: () => ({
            to: "/content/$collection/$id",
            params: { collection: name, id: crypto.randomUUID() },
            search: { isNew: true },
          }),
        })),
  },
});

/** The language to write in, for a page that there is only one of. */
const Written = z.object({ language: z.catch(z.optional(z.string()), undefined) });
type ListSearch = Parameters<typeof readAddress>[0] & z.input<typeof Written>;

const list = createRoute({
  getParentRoute: () => root,
  path: "/",
  validateSearch: (search: ListSearch) => ({ ...readAddress(search), ...Written.parse(search) }),
  component: CollectionPage,
});

/** A page of its own, such as the homepage, opens at once. Everything else has a list first. */
function CollectionPage() {
  const { collection: name } = getRouteApi("/studio/content/$collection/").useParams();
  const { language } = list.useSearch();
  const collection = useCollection(name);
  if (collection?.made === "single")
    return <EntryPage collection={name} id={name} isNew={false} language={language} />;
  return collection?.made === "content" ? <EntriesPage collection={collection} /> : <NotFound />;
}

const one = createRoute({
  getParentRoute: () => root,
  path: "$id",
  validateSearch: z.object({
    isNew: z.catch(z.optional(z.boolean()), undefined),
    language: z.catch(z.optional(z.string()), undefined),
    /** Another language to have in view, such as the one to translate from. */
    beside: z.catch(z.optional(z.string()), undefined),
    market: z.catch(z.optional(z.string()), undefined),
  }),
  component: OneEntry,
});

function OneEntry() {
  const { collection, id } = one.useParams();
  const { isNew = false, language, beside } = one.useSearch();
  return (
    <EntryPage collection={collection} id={id} isNew={isNew} language={language} beside={beside} />
  );
}

/** One of the texts that an entry has or had: its draft, what is planned, or a version by number. */
const Which = z.union([z.literal(["draft", "planned", "online"]), z.int()]);
export type Which = z.infer<typeof Which>;

const history = createRoute({
  getParentRoute: () => root,
  path: "$id/history",
  validateSearch: z.object({
    language: z.catch(z.optional(z.string()), undefined),
    version: z.catch(z.optional(Which), undefined),
    against: z.catch(z.optional(Which), undefined),
  }),
  component: OneHistory,
});

function OneHistory() {
  const { collection, id } = history.useParams();
  return <HistoryPage key={`${collection} ${id}`} collection={collection} id={id} />;
}

const isOwnPage = ({ name, made }: Collection) =>
  made === "single" || (made === "content" && !isOfShop(name));

export const overviewRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/website",
  component: lazyPage(() => import("./overview-page.tsx"), "OverviewPage"),
  staticData: {
    // The menu leads straight to the only one.
    isHere: ({ site, opens }) => opens("content") && site.collections.filter(isOwnPage).length > 1,
    menu: ({ names }) => [
      {
        part: "website",
        page: "content",
        label: names.content,
        icon: LayoutList,
        link: { to: "/website" },
      },
    ],
  },
});

export const translationsRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: "/translations",
  validateSearch: z.object({ language: z.catch(z.optional(z.string()), undefined) }),
  component: lazyPage(() => import("./translations-page.tsx"), "TranslationsPage"),
  staticData: {
    isHere: ({ opens }) => opens("translations"),
    menu: ({ names }) => [
      {
        part: "website",
        page: "translations",
        label: names.translations,
        icon: Languages,
        link: { to: "/translations" },
      },
    ],
  },
});

export const contentRoute = root.addChildren([list, one, history]);
