import type { Question } from "../../api.ts";
import type { Stock } from "../data.ts";

/** What somebody typed for a variant, beside what they saw when they began. */
interface Count extends Pick<Stock, "product" | "revision" | "isCounted"> {
  readonly from: number | null;
  /** `null` if it never runs out. */
  readonly text: string | null;
}
/** The counts that somebody works on, by the ID of the variant. */
export type Counts = ReadonlyMap<string, Count>;

export type Batch = Question<"stock.count">;
type Seen = Pick<Stock, "product" | "variant" | "onShelf" | "revision" | "isCounted">;

/** The most that the Runtime takes at once. */
const mostAtOnce = 100;

/** A number to save, or undefined for a text that is none. */
export const readCount = (text: string) =>
  /^\d{1,7}$/u.test(text.trim()) ? Number(text) : undefined;

/**
 * Only the difference to what somebody saw counts. So a row keeps that number from the first key on,
 * whatever is sent meanwhile.
 */
export const typeCount = (
  counts: Counts,
  { product, variant, onShelf, revision, isCounted }: Seen,
  text: string | null,
): Counts =>
  new Map([
    ...counts,
    [variant, { product, from: onShelf, revision, isCounted, ...counts.get(variant), text }],
  ]);

/** What there is to save. For something new, "none" is a number to save too. */
export const changesIn = (counts: Counts): Batch["changes"] =>
  [...counts].flatMap(([variant, { product, revision, from, isCounted, text }]) => {
    const to = text === null ? null : readCount(text);
    return to === undefined || (to === from && isCounted)
      ? []
      : [{ product, variant, revision, from, to }];
  });

/** Once a batch is saved, its numbers are what everything after it starts from. */
export function startFrom(counts: Counts, { changes }: Batch): Counts {
  const next = new Map(counts);
  for (const { variant, revision, to } of changes) {
    const count = next.get(variant);
    if (count) next.set(variant, { ...count, revision: revision + 1, from: to, isCounted: true });
  }
  return next;
}

/**
 * What to send for these counts. The answer to a batch in doubt got lost, and the Runtime may have
 * saved it. So it goes first and under its own name, and whatever somebody typed since comes on top.
 */
export function batchesOf(counts: Counts, inDoubt?: Batch, limit = mostAtOnce): readonly Batch[] {
  // A retry cannot include a removed variant. The original revisions prevent a second count
  // if the shop already accepted the larger batch.
  const retry = inDoubt?.changes.every(({ variant }) => counts.has(variant)) ? inDoubt : undefined;
  const changes = changesIn(retry ? startFrom(counts, retry) : counts);
  const batches = Map.groupBy(changes, (_, index) => Math.floor(index / limit));
  return [
    ...(retry ? [retry] : []),
    ...[...batches.values()].map((some) => ({ once: crypto.randomUUID(), changes: some })),
  ];
}

/** Leaves out the rows with nothing to save, and keeps what somebody is still typing. */
export const unfinished = (counts: Counts): Counts =>
  new Map(
    [...counts].filter(
      ([, { from, isCounted, text }]) =>
        !isCounted || from !== (text === null ? null : readCount(text)),
    ),
  );

/** Which rows need a fresh count after a colleague counted or sent goods. */
export const soldMeanwhile = (
  { changes }: Batch,
  now: readonly Pick<Stock, "variant" | "revision" | "onShelf">[],
): ReadonlySet<string> =>
  new Set(
    changes.flatMap(({ variant, revision, from, to }) => {
      const current = now.find((one) => one.variant === variant);
      if (current && current.revision !== revision) return [variant];
      const onShelf = current?.onShelf ?? 0;
      return from !== null && to !== null && onShelf + to - from < 0 ? [variant] : [];
    }),
  );
