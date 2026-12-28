import { useQuery, type QueryClient } from "@tanstack/react-query";

import { api, ask, type Answer } from "../../api.ts";
import { followsSales } from "../data.ts";

export type Item = Answer<"stock.items">["items"][number];
export type Level = Item["levels"][number];
export type Location = Answer<"stock.locations">[number];
export type Transfer = Answer<"stock.transfers">[number];

/** The most that the Runtime takes or shows at once. */
export const mostItems = 100;

export const locationsQuery = ask("stock.locations", {});
export const itemQuery = (item: string) => ({ ...ask("stock.item", { item }), ...followsSales });

/** Places to choose from. A shop with one of them never has to think about it. */
export function useLocations() {
  const query = useQuery(locationsQuery);
  const all = query.data ?? [];
  const open = all.filter(({ active }) => active);
  return {
    query,
    all,
    open,
    isSeveral: open.length > 1,
    nameOf: (id: string) => all.find((one) => one.id === id)?.name ?? id,
  };
}

const named = (ids: readonly string[]) =>
  ask("stock.items", { show: "all", search: null, limit: mostItems, cursor: null, ids });

/** These items, whether or not anybody sells them, such as those in a transfer. */
export function useItems(ids: readonly string[]) {
  const query = useQuery({ ...named(ids.toSorted()), enabled: ids.length > 0 });
  return { query, itemOf: (id: string) => query.data?.items.find((item) => item.id === id) };
}

/** The item as it is now, and not as the page last saw it. */
export const readItem = (client: QueryClient, item: string) =>
  client.query({ ...ask("stock.item", { item }), staleTime: 0 });

/** What somebody can pick, by a name, a SKU or a barcode. */
export async function searchItems(
  text: string,
  { signal }: { readonly signal: AbortSignal; readonly page: number },
) {
  const { items, nextCursor } = await api.call(
    "stock.items",
    { show: "all", search: text || null, limit: 20, cursor: null },
    { signal },
  );
  return { items, hasMore: nextCursor !== null };
}

export const levelAt = ({ levels }: Pick<Item, "levels">, location: string) =>
  levels.find((level) => level.location === location);

/** Whether an earlier try with this key reached the shop, although its answer got lost. */
export async function wasRecorded(client: QueryClient, item: string, once: string) {
  const { items } = await client.query({
    ...ask("stock.history", { item, cursor: null }),
    staleTime: 0,
  });
  return items.some(({ source }) => source === once);
}
