import type { EntryTitle, StaffCollection } from "@pakshi/staff";
import { queryOptions, useQueries } from "@tanstack/react-query";

import { api } from "../api.ts";
import { titleField } from "../content/entries.ts";
import { recordTitle } from "./data.ts";
import { recordsKey } from "./queries.ts";

/** What a reference points at. A published collection has no definition here. */
export interface Target {
  name: string;
  records: StaffCollection | undefined;
}

type Wanted = { ids: readonly string[] } | { search: string };

async function findRecords(
  collection: StaffCollection,
  wanted: Wanted,
): Promise<readonly EntryTitle[]> {
  const field = titleField(collection.fields);
  const searched = "search" in wanted && field && wanted.search;
  const { items } = await api.data("list", {
    collection: collection.name,
    limit: 50,
    ...("ids" in wanted && { where: { id: { in: wanted.ids } } }),
    ...(searched && { where: { [field]: { contains: searched } } }),
    ...(field && { orderBy: { [field]: "asc" } }),
  });
  return items.map((record) => ({
    id: record.id,
    title: recordTitle(collection, record) || record.id,
  }));
}

export const titlesQuery = ({ name, records }: Target, wanted: Wanted) =>
  queryOptions({
    queryKey: [...recordsKey(name), "titles", wanted],
    queryFn: () =>
      records ? findRecords(records, wanted) : api.data("entries", { collection: name, ...wanted }),
  });

const most = 50;

/** Names whatever records point at. An entry that staff withdrew has no title. */
export function useTitles(wanted: readonly (Target & { ids: readonly string[] })[]) {
  const queries = wanted.flatMap(({ ids, ...target }) => {
    const unique = [...new Set(ids)].toSorted((a, b) => (a < b ? -1 : 1));
    const chunks = Array.from({ length: Math.ceil(unique.length / most) }, (_, index) =>
      unique.slice(index * most, (index + 1) * most),
    );
    return chunks.map((chunk) => titlesQuery(target, { ids: chunk }));
  });
  return useQueries({
    queries,
    combine: (results) => ({
      pending: results.some(({ data }) => data === undefined),
      titles: new Map(results.flatMap(({ data = [] }) => data.map(({ id, title }) => [id, title]))),
    }),
  });
}
