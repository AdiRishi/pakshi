import type { Transfer } from "./items.ts";

export interface Arrived {
  readonly received: number | null;
  readonly damaged: number | null;
}
/** What somebody typed, by item. */
export type Receipt = Readonly<Record<string, Arrived>>;

/** What to record. The rest stays on its way unless `isAll` says that nothing else is coming. */
export const linesOf = (
  waiting: readonly Pick<Transfer["lines"][number], "item" | "remaining">[],
  receipt: Receipt,
  isAll: boolean,
) =>
  waiting.flatMap(({ item, remaining }) => {
    const received = receipt[item]?.received ?? 0;
    const damaged = receipt[item]?.damaged ?? 0;
    const missing = isAll ? Math.max(0, remaining - received - damaged) : 0;
    return received + damaged + missing > 0 ? [{ item, received, damaged, missing }] : [];
  });
