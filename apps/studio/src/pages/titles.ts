import type { PageEntry, TitlesQuery } from "@pakshi/staff";
import { queryOptions, useQueries } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { pagesKey } from "./queries.ts";

export const titlesQuery = (page: PageEntry, wanted: TitlesQuery) =>
  queryOptions({
    queryKey: [...pagesKey(page), page.name, "titles", wanted],
    queryFn: () => api.page(page.module, page.name)("titles", wanted),
  });

const most = 50;

/** Names whatever rows point at, and says which entries staff have withdrawn. */
export function useTitles(
  page: PageEntry,
  wanted: readonly { collection: string; ids: readonly string[] }[],
) {
  const { t } = useTranslation();
  const queries = wanted.flatMap(({ collection, ids }) => {
    const unique = [...new Set(ids)].toSorted((a, b) => (a < b ? -1 : 1));
    const chunks = Array.from({ length: Math.ceil(unique.length / most) }, (_, index) =>
      unique.slice(index * most, (index + 1) * most),
    );
    return chunks.map((chunk) => titlesQuery(page, { collection, ids: chunk }));
  });
  return useQueries({
    queries,
    combine: (results) => ({
      pending: results.some(({ data }) => data === undefined),
      titles: new Map(
        results.flatMap(({ data = [] }) =>
          data.map(({ id, title, withdrawn }) => [
            id,
            withdrawn ? t("records.withdrawn", { entry: title || t("content.untitled") }) : title,
          ]),
        ),
      ),
    }),
  });
}
