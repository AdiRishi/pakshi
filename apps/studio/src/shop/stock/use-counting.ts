import { StaffRefusal } from "@repo/staff-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { api, ask } from "../../api.ts";
import { toasts } from "../../components/toasts.tsx";
import { useWords } from "../../i18n/words.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import type { Stock } from "../data.ts";
import { words } from "./count-words.ts";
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
export function useCounting(
  active: ReadonlySet<string>,
  withPrices?: (batch: Batch) => Promise<void>,
) {
  const labels = useWords(words);
  const client = useQueryClient();
  const [typed, setTyped] = useState<Counts>(new Map());
  /** These need a fresh count. */
  const [again, setAgain] = useState<ReadonlySet<string>>(new Set());
  const inDoubt = useRef<Batch>(undefined);
  const counts = new Map([...typed].filter(([variant]) => active.has(variant)));
  const changes = changesIn(counts);

  /** The rows of these show the number of now. */
  async function askAgain(batch: Batch) {
    const products = [...new Set(batch.changes.map(({ product }) => product))];
    const now = await client.query({ ...ask("stock.of", { products }), staleTime: 0 });
    const gone = soldMeanwhile(batch, now);
    setAgain(gone);
    setTyped((old) => new Map([...old].filter(([variant]) => !gone.has(variant))));
  }

  const save = useMutation({
    mutationFn: async () => {
      for (const batch of batchesOf(counts, inDoubt.current, withPrices ? 1000 : undefined)) {
        const isRetry = inDoubt.current === batch;
        inDoubt.current = batch;
        try {
          if (withPrices) await withPrices(batch);
          else await api.call("stock.count", batch);
        } catch (error) {
          if (error instanceof StaffRefusal) {
            const isStale = error.code === "condition";
            // At most one count is saved for the revision that they saw, so after this refusal the next
            // one needs no answer about the last. Any other refusal leaves that in doubt.
            if (!isRetry || isStale) inDoubt.current = undefined;
            if (isStale) await askAgain(batch);
          }
          throw error;
        }
        inDoubt.current = undefined;
        setTyped((old) => startFrom(old, batch));
      }
      return changes.length;
    },
    onSuccess: (count) => {
      setAgain(new Set());
      toasts.add({ title: labels.saved(count) });
    },
    onSettled: async () => {
      await refreshShopAndMoney(client);
      setTyped(unfinished);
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
    type: (stock: Stock, text: string | null) => setTyped((old) => typeCount(old, stock, text)),
  };
}
export type Counting = ReturnType<typeof useCounting>;
