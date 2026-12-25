import { StaffRefusal } from "@repo/staff-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ask, type Question } from "../../api.ts";
import { toasts } from "../../components/toasts.tsx";
import { refreshShop, type Stock } from "../data.ts";

/** What somebody typed for a variant, beside the number that they saw then. */
interface Typed {
  readonly product: string;
  readonly from: number | null;
  /** `null` if it never runs out. */
  readonly text: string | null;
}

/** A number to save, or undefined for a text that is none. */
export const readCount = (text: string) =>
  /^\d{1,7}$/u.test(text.trim()) ? Number(text) : undefined;

/** The batch that the Runtime takes at once. */
const mostAtOnce = 100;

type Batch = Question<"shop.change_stock">;

/** The numbers of a batch are saved, so they are what everything after it starts from. */
const startFrom = (typed: ReadonlyMap<string, Typed>, { changes }: Batch) => {
  const next = new Map(typed);
  for (const { variant, to } of changes) {
    const one = next.get(variant);
    if (one) next.set(variant, { ...one, from: to });
  }
  return next;
};

/**
 * Numbers that somebody types one after the other and then saves together. Only the difference to what
 * they saw counts, so a row keeps that number from the first key on, whatever is sold meanwhile.
 */
export function useCounting() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [typed, setTyped] = useState<ReadonlyMap<string, Typed>>(new Map());
  /** Fewer than none would have been left of these. */
  const [again, setAgain] = useState<ReadonlySet<string>>(new Set());

  const changes = [...typed].flatMap(([variant, { product, from, text }]) => {
    const to = text === null ? null : readCount(text);
    return to === undefined || to === from ? [] : [{ product, variant, from, to }];
  });
  const isWrong = [...typed.values()].some(
    ({ text }) => text !== null && text.trim() !== "" && readCount(text) === undefined,
  );

  /** Sent without an answer. The Runtime may have saved it, so nobody may send it as a new one. */
  const inDoubt = useRef<Batch>(undefined);
  async function send(batch: Batch) {
    inDoubt.current = batch;
    try {
      await api.call("shop.change_stock", batch);
    } catch (error) {
      if (error instanceof StaffRefusal) inDoubt.current = undefined;
      throw error;
    }
    inDoubt.current = undefined;
    setTyped((old) => startFrom(old, batch));
  }

  const save = useMutation({
    mutationFn: async () => {
      let rest = changes;
      const before = inDoubt.current;
      if (before) {
        // With the same name it counts once, and what somebody typed since comes on top.
        await send(before);
        const saved = new Map(before.changes.map(({ variant, to }) => [variant, to]));
        rest = changes
          .map((one) => ({
            ...one,
            from: saved.has(one.variant) ? (saved.get(one.variant) ?? null) : one.from,
          }))
          .filter(({ from, to }) => from !== to);
      }
      for (let start = 0; start < rest.length; start += mostAtOnce)
        await send({
          once: crypto.randomUUID(),
          changes: rest.slice(start, start + mostAtOnce),
        });
      return changes.length;
    },
    onSuccess: async (count) => {
      setAgain(new Set());
      toasts.add({ title: t("stock.saved", { count }) });
      await refreshShop(client);
      setTyped(new Map());
    },
    onError: async (error) => {
      if (!(error instanceof StaffRefusal) || error.code !== "condition") return;
      const products = [...new Set(changes.map(({ product }) => product))];
      const now = await client.query({ ...ask("shop.stock", { products }), staleTime: 0 });
      const gone = changes.filter(({ variant, from, to }) => {
        const stock = now.find((one) => one.variant === variant)?.stock ?? 0;
        return from !== null && to !== null && stock + to - from < 0;
      });
      setAgain(new Set(gone.map(({ variant }) => variant)));
      // Whoever counts these again sees the number of now.
      setTyped(
        (old) => new Map([...old].filter(([one]) => gone.every(({ variant }) => variant !== one))),
      );
      await refreshShop(client);
    },
  });

  return {
    typed,
    again,
    changes,
    isWrong,
    save,
    type: (
      { product, variant, stock }: Pick<Stock, "product" | "variant" | "stock">,
      text: Typed["text"],
    ) =>
      setTyped((old) => {
        const known = old.get(variant) ?? { product, from: stock };
        return new Map([...old, [variant, { ...known, text }]]);
      }),
  };
}
export type Counting = ReturnType<typeof useCounting>;
