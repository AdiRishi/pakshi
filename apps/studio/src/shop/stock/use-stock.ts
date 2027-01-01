import { queryOptions, useQueries } from "@tanstack/react-query";

import { api } from "../../api.ts";
import { pageSize } from "../../listing/view.ts";
import { useCan } from "../../shell/me.ts";
import { followsSales, type Stock } from "../data.ts";

/** What there is of these products. A list that grows asks only for its new page. */
export function useStock(products: readonly string[]) {
  const isTheirs = useCan()("stock.edit");
  const pages = Map.groupBy(products, (_, index) => Math.floor(index / pageSize));
  const answers = useQueries({
    queries: [...pages.values()].map((products) =>
      queryOptions({
        queryKey: ["stock.of", { products }],
        queryFn: ({ signal }) => api.call("stock.of", { products }, { signal }),
        ...followsSales,
        enabled: isTheirs,
      }),
    ),
  });
  const failed = answers.find(({ isLoadingError }) => isLoadingError);
  return {
    stocks: answers.flatMap(({ data = [] }): readonly Stock[] => data),
    isPending: answers.some(({ isPending }) => isPending),
    failed: failed?.error && { error: failed.error, retry: () => failed.refetch() },
  };
}
