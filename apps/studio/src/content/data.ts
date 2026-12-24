import type { ContentConfig, ContentDraft } from "@pakshi/staff";
import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { useParams, useSearch } from "@tanstack/react-router";
import { createContext, use } from "react";

import { api } from "../api.ts";

const ConfigContext = createContext<ContentConfig | undefined>(undefined);
export const ConfigProvider = ConfigContext;

export function useConfig() {
  const config = use(ConfigContext);
  if (!config) throw new Error("This screen needs the site's collections.");
  return config;
}

export type ContentCollection = ContentConfig["collections"][string];

export const collectionKey = (collection: string) => ["content", collection] as const;

export const entryQuery = (collection: string, id: string, locale: string) =>
  queryOptions({
    queryKey: [...collectionKey(collection), "entry", id, locale],
    queryFn: () => api.content("get", { collection, id, locale }),
  });

export const historyQuery = (collection: string, id: string, locale: string) =>
  queryOptions({
    queryKey: [...collectionKey(collection), "history", id, locale],
    queryFn: () => api.content("history", { collection, id, locale }),
  });

/** One save moves the version of every language, so everything else about the collection is stale. */
export async function rememberDraft(client: QueryClient, draft: ContentDraft) {
  const { queryKey } = entryQuery(draft.collection, draft.id, draft.locale);
  await client.cancelQueries({ queryKey });
  client.setQueryData(queryKey, draft);
  await client.invalidateQueries({
    queryKey: collectionKey(draft.collection),
    predicate: (query) => query.queryKey.join() !== queryKey.join(),
  });
}

export async function forgetEntry(client: QueryClient, collection: string, id: string) {
  for (const kind of ["entry", "history"])
    client.removeQueries({ queryKey: [...collectionKey(collection), kind, id] });
  // Other entries can show the title of the one that is gone.
  await client.invalidateQueries({ queryKey: ["content"] });
}

/** The address of an entry nobody has saved. The server never issues it as an ID. */
export const unsaved = "new";

interface Place {
  collection: string;
  definition: ContentCollection;
  locale: string;
}

/** The collection and content language in the address, or nothing when the site lacks the collection. */
export function usePlace(): Place | undefined {
  const config = useConfig();
  const { collection } = useParams({ from: "/content/$collection" });
  const search = useSearch({ from: "/content/$collection" });
  const definition = Object.hasOwn(config.collections, collection)
    ? config.collections[collection]
    : undefined;
  if (!definition) return undefined;
  const locale =
    search.locale && config.locales.includes(search.locale) ? search.locale : config.defaultLocale;
  return { collection, definition, locale };
}
