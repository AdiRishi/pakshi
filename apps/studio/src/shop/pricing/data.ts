import type { QueryClient } from "@tanstack/react-query";

import { api, ask, type Answer, type Question } from "../../api.ts";
import { refreshShopAndMoney } from "../../money/data.ts";

export type Market = Answer<"pricing.readiness">[number];
export type PricedVariant = Answer<"pricing.variants">["items"][number];

/** Every market with what it still lacks, also one that is closed to buyers. */
export const marketsQuery = ask("pricing.readiness", {});
export const groupsQuery = ask("pricing.groups", {});
export const listsQuery = ask("pricing.lists", {});
export const promotionQuery = (id: string) => ask("pricing.promotion", { id });
/** Those of a market that work now, and those that begin later. */
export const codesQuery = (market: string, standing: "works" | "not_yet") =>
  ask("pricing.promotions", { market, standing, search: "", cursor: null });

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
