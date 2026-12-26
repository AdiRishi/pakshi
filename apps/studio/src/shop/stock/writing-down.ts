import type { Question } from "../../api.ts";
import type { Stock } from "../data.ts";

/** What somebody writes down: what is on the shelf, what came in, or why something is gone. */
export const works = ["count", "receive", "damaged", "lost", "sold"] as const;
export type Work = (typeof works)[number];

/** What somebody typed for a variant. */
export interface Typed extends Pick<Stock, "product" | "revision"> {
  /** What was on the shelf when they began. Only the difference counts. */
  readonly from: number | null;
  /** Empty while they are still typing. */
  readonly units: number | null;
  /** They say that it never runs out. */
  readonly isEndless: boolean;
}
/** By the ID of the variant. */
export type Numbers = Readonly<Record<string, Typed>>;

/** Whatever is sent meanwhile, the number that somebody saw first stays. */
export const typeUnits = (
  before: Typed | undefined,
  { product, revision, onShelf }: Pick<Stock, "product" | "revision" | "onShelf">,
  typed: Pick<Typed, "units" | "isEndless">,
): Typed => ({ product, revision, from: onShelf, ...before, ...typed });

/** Leaves out what isn't filled in, and what is as it was. For something new, "none" says something too. */
export const saidIn = (
  work: Work,
  numbers: Numbers,
  isCounted: (variant: string) => boolean,
): readonly (readonly [variant: string, typed: Typed])[] =>
  Object.entries(numbers).filter(([variant, { from, units, isEndless }]) => {
    if (isEndless) return from !== null;
    if (work !== "count") return units !== null && units > 0;
    return units !== null && (units !== from || !isCounted(variant));
  });

/** The most that the Runtime takes at once. */
const mostAtOnce = 100;

type Asked =
  | { readonly ask: "stock.count"; readonly input: Question<"stock.count"> }
  | { readonly ask: "stock.receive"; readonly input: Question<"stock.receive"> }
  | { readonly ask: "stock.take_out"; readonly input: Question<"stock.take_out"> };

/**
 * What to ask the Runtime for. The same `once` with the same numbers gives the same questions, so that
 * whoever tries again after a lost answer counts nothing twice.
 */
export function questionsOf(
  work: Work,
  said: ReturnType<typeof saidIn>,
  { once, note }: { readonly once: string; readonly note: string },
): readonly Asked[] {
  const parts = Map.groupBy(said, (_, index) => Math.floor(index / mostAtOnce));
  return [...parts].map(([part, some]): Asked => {
    const named = { once: `${once}:${part}`, note };
    if (work === "count")
      return {
        ask: "stock.count",
        input: {
          ...named,
          changes: some.map(([variant, { product, revision, from, units, isEndless }]) => ({
            product,
            variant,
            revision,
            from,
            to: isEndless ? null : units,
          })),
        },
      };
    const things = some.map(([variant, { units }]) => ({ variant, units: units ?? 0 }));
    return work === "receive"
      ? { ask: "stock.receive", input: { ...named, things } }
      : { ask: "stock.take_out", input: { ...named, reason: work, things } };
  });
}
