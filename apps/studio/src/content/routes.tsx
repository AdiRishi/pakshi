import { isOfShop } from "@repo/definition";
import { createRoute, getRouteApi } from "@tanstack/react-router";
import { FileText, PanelTop, Plus } from "lucide-react";
import * as z from "zod/mini";

import { readAddress } from "../lists/address.ts";
import { NotFound } from "../shell/not-found.tsx";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";
import { useCollection } from "../shell/site.ts";

const EntriesPage = lazyPage(() => import("./list-page.tsx"), "EntriesPage");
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

const list = createRoute({
  getParentRoute: () => root,
  path: "/",
  validateSearch: readAddress,
  component: CollectionPage,
});

/** A page of its own, such as the homepage, opens at once. Everything else has a list first. */
function CollectionPage() {
  const { collection: name } = getRouteApi("/studio/content/$collection/").useParams();
  const collection = useCollection(name);
  if (collection?.made === "single") return <EntryPage collection={name} id={name} isNew={false} />;
  return collection?.made === "content" ? <EntriesPage collection={collection} /> : <NotFound />;
}

const one = createRoute({
  getParentRoute: () => root,
  path: "$id",
  validateSearch: z.object({ isNew: z.catch(z.optional(z.boolean()), undefined) }),
  component: OneEntry,
});

function OneEntry() {
  const { collection, id } = one.useParams();
  const { isNew = false } = one.useSearch();
  return <EntryPage collection={collection} id={id} isNew={isNew} />;
}

export const contentRoute = root.addChildren([list, one]);
