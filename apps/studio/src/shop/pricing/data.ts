import { type QueryClient, queryOptions } from "@tanstack/react-query";

import { api, ask, type Answer, type Question } from "../../api.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import type { Promotion } from "./rules.ts";

export type Market = Answer<"pricing.readiness">[number];
export type PricedVariant = Answer<"pricing.variants">["items"][number];

/** Every market with what it still lacks, also one that is closed to buyers. */
export const marketsQuery = ask("pricing.readiness", {});
export const groupsQuery = ask("pricing.groups", {});
export const listsQuery = ask("pricing.lists", {});
export const promotionQuery = (id: string) => ask("pricing.promotion", { id });
/**
 * Every code of a market that works now or begins later. It reads all pages, because a page that seems
 * to lack one would say that no code meets a sale.
 */
export const codesQuery = (market: string) =>
  queryOptions({
    queryKey: ["pricing.promotions", "working", market],
    queryFn: async ({ signal }) => {
      const readAll = async (standing: "works" | "not_yet") => {
        const codes: Promotion[] = [];
        let cursor: string | null = null;
        do {
          const page: Answer<"pricing.promotions"> = await api.call(
            "pricing.promotions",
            { market, standing, search: "", cursor },
            { signal },
          );
          codes.push(...page.items);
          cursor = page.nextCursor;
        } while (cursor !== null);
        return codes;
      };
      return (await Promise.all([readAll("works"), readAll("not_yet")])).flat();
    },
  });

/** The most that a list or one change of prices can have. */
export const mostPrices = 1000;

const everything = { search: null, limit: mostPrices, cursor: null };
export const variantsQuery = (market: string, ids: readonly string[]) =>
  ask("pricing.variants", { ...everything, market, ids });
export const unpricedQuery = (market: string) =>
  ask("pricing.variants", { ...everything, market, unpriced: true });
export const findVariants = (
  market: string,
  { search = "", ...asked }: Partial<Question<"pricing.variants">>,
  signal?: AbortSignal,
) =>
  api.call(
    "pricing.variants",
    { ...everything, ...asked, market, search: search?.trim() || null },
    signal && { signal },
  );

/** Reads everything again, also if a colleague was faster, so that the form shows what they saved. */
export async function saving<Answered>(client: QueryClient, save: () => Promise<Answered>) {
  try {
    await save();
  } finally {
    await refreshShopAndMoney(client);
  }
}
