import { StaffRefusal } from "@repo/staff-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ask } from "../../api.ts";
import { toasts } from "../../components/toasts.tsx";
import { refreshShopAndMoney } from "../../money/data.ts";
import type { Stock } from "../data.ts";
import {
  batchesOf,
  changesIn,
  readCount,
  soldMeanwhile,
  startFrom,
  typeCount,
  unfinished,
  type Batch,
  type Counts,
} from "./counting.ts";

/** Numbers that somebody types one after the other and then saves together. */
export function useCounting(withPrices?: (batch: Batch) => Promise<void>) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [counts, setCounts] = useState<Counts>(new Map());
  /** Somebody bought so many of these that they have to be counted again. */
  const [again, setAgain] = useState<ReadonlySet<string>>(new Set());
  const inDoubt = useRef<Batch>(undefined);
  const changes = changesIn(counts);

  /** The rows of these show the number of now. */
  async function askAgain(batch: Batch) {
    const products = [...new Set(batch.changes.map(({ product }) => product))];
    const now = await client.query({ ...ask("shop.stock", { products }), staleTime: 0 });
    const gone = soldMeanwhile(batch, now);
    setAgain(gone);
    setCounts((old) => new Map([...old].filter(([variant]) => !gone.has(variant))));
  }

  const save = useMutation({
    mutationFn: async () => {
      for (const batch of batchesOf(counts, inDoubt.current, withPrices ? 1000 : undefined)) {
        inDoubt.current = batch;
        try {
          if (withPrices) await withPrices(batch);
          else await api.call("shop.change_stock", batch);
        } catch (error) {
          if (error instanceof StaffRefusal) {
            inDoubt.current = undefined;
            if (error.code === "condition") await askAgain(batch);
          }
          throw error;
        }
        inDoubt.current = undefined;
        setCounts((old) => startFrom(old, batch));
      }
      return changes.length;
    },
    onSuccess: (count) => {
      setAgain(new Set());
      toasts.add({ title: t("stock.saved", { count }) });
    },
    onSettled: async () => {
      await refreshShopAndMoney(client);
      setCounts(unfinished);
    },
  });

  return {
    counts,
    again,
    changes,
    isWrong: [...counts.values()].some(
      ({ text }) => text !== null && text.trim() !== "" && readCount(text) === undefined,
    ),
    save,
    type: (stock: Stock, text: string | null) => setCounts((old) => typeCount(old, stock, text)),
  };
}
export type Counting = ReturnType<typeof useCounting>;
