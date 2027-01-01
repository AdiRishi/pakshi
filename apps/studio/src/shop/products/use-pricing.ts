import type { WireMoney } from "@repo/definition/wire";
import { StaffRefusal } from "@repo/staff-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api, ask, type Answer, type Question } from "../../api.ts";
import type { Amount } from "../../money/amount-input.tsx";
import { refreshShopAndMoney } from "../../money/data.ts";
import { useSite } from "../../shell/site.ts";
import { usualMarket } from "../markets.ts";
import type { Market } from "./availability.ts";

type Saved = Answer<"shop.prices">[number];
type Name = "price" | "recommended";
type Change = Question<"shop.set_prices">["changes"][number];
type Stock = Question<"stock.count">;
interface Edit {
  /** Where the price counts. Another market has a price of its own for the same variant. */
  readonly market: string;
  readonly product: string;
  readonly variant: string;
  readonly name: Name;
  readonly from: WireMoney | null;
  readonly to: Amount;
  /** What somebody typed, while `to` is undefined. */
  readonly text?: string | undefined;
}

interface PricingOptions {
  /** Prices of other variants than these aren't saved. */
  readonly active?: ReadonlySet<string>;
  /** The usual one if it is missing. */
  readonly market?: Pick<Market, "id" | "currency"> | undefined;
}

/** The first keystroke fixes the price the person saw, even if a refresh brings a colleague's edit. */
export function usePricing(
  rows: readonly (Pick<Saved, "variant" | "price"> & Partial<Pick<Saved, "recommended">>)[],
  { active, market }: PricingOptions = {},
) {
  const client = useQueryClient();
  const usual = useSite().shop?.currency ?? "";
  const currency = market?.currency ?? usual;
  const where = market && { market: market.id };
  const here = market?.id ?? usualMarket;
  const keyOf = (variant: string, name: Name) => `${here}:${variant}:${name}`;
  const [edits, setEdits] = useState<ReadonlyMap<string, Edit>>(new Map());
  const saved = new Map(rows.map((row) => [row.variant, row]));
  const seen = (variant: string, name: Name): WireMoney | null => {
    const value = saved.get(variant)?.[name];
    return value?.$money ? { $money: value.$money } : null;
  };
  // A wrong price that nobody can see any more would stop the others from being saved.
  const isShown = ({ variant, to }: Edit) =>
    active ? active.has(variant) : to !== undefined || saved.has(variant);
  const waiting = [...edits.values()].filter((edit) => edit.market === here && isShown(edit));
  const changes = new Map<string, Change>();
  for (const { product, variant, name, from, to } of waiting)
    if (to !== undefined)
      changes.set(variant, { ...changes.get(variant), product, variant, [name]: { from, to } });

  const save = useMutation({
    mutationFn: async (stock?: Stock) => {
      await api.call("shop.set_prices", {
        ...where,
        changes: [...changes.values()],
        ...(stock && { stock }),
      });
    },
    onSettled: async (_, error) => {
      await refreshShopAndMoney(client);
      if (error && !(error instanceof StaffRefusal && error.code === "condition")) return;
      // Only the fields a colleague changed need retyping. A refused count leaves all prices intact.
      const products = [...new Set(waiting.map(({ product }) => product))];
      const latest = error
        ? await client.query({ ...ask("shop.prices", { products, ...where }), staleTime: 0 })
        : [];
      const fresh = new Map(latest.map((row) => [row.variant, row]));
      setEdits((now) => {
        const next = new Map(now);
        for (const edit of waiting) {
          const { variant, name, from } = edit;
          const key = keyOf(variant, name);
          if (error && fresh.get(variant)?.[name]?.$money?.[0] === from?.$money[0]) continue;
          if (now.get(key) === edit) next.delete(key);
        }
        return next;
      });
    },
  });

  return {
    currency,
    count: waiting.length,
    discard: () => {
      setEdits(new Map());
      save.reset();
    },
    isWrong: waiting.some(({ to }) => to === undefined),
    save,
    value(variant: string, name: Name): Amount {
      const edit = edits.get(keyOf(variant, name));
      return edit ? edit.to : seen(variant, name);
    },
    /** What to show in the place of a value that is undefined, and whose it is. */
    inputOf: (variant: string, name: Name) => ({
      target: keyOf(variant, name),
      unread: edits.get(keyOf(variant, name))?.text,
    }),
    /** `text` is what stands there if it is no price. */
    type(product: string, variants: readonly string[], name: Name, to: Amount, text?: string) {
      setEdits((now) => {
        const next = new Map(now);
        for (const variant of variants) {
          const key = keyOf(variant, name);
          const old = now.get(key);
          const from = old ? old.from : seen(variant, name);
          if (to !== undefined && to?.$money[0] === from?.$money[0]) next.delete(key);
          else
            next.set(key, {
              market: here,
              product,
              variant,
              name,
              from,
              to,
              ...(to === undefined && { text }),
            });
        }
        return next;
      });
    },
  };
}

export type Pricing = ReturnType<typeof usePricing>;
