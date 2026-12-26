import type { Question } from "../../api.ts";
import type { Stock } from "../data.ts";

/** What somebody writes down: a count, a change in stock or a warning number. */
export const works = ["count", "receive", "damaged", "lost", "sold", "warnings"] as const;
export type Work = (typeof works)[number];

/** What somebody typed for a variant. */
export interface Typed extends Pick<Stock, "product" | "revision"> {
  /** The original count or warning number. Of a count, only the difference counts. */
  readonly from: number | null;
  /** Empty for a warning that follows the shop, or while typing a count. */
  readonly units: number | null;
  /** They say that it never runs out. */
  readonly isEndless: boolean;
}
/** By the ID of the variant. */
export type Numbers = Readonly<Record<string, Typed>>;

/** Whatever is sent meanwhile, the number that somebody saw first stays. */
export const typeUnits = (
  work: Work,
  before: Typed | undefined,
  { product, revision, onShelf, lowAt }: Pick<Stock, "product" | "revision" | "onShelf" | "lowAt">,
  typed: Pick<Typed, "units" | "isEndless">,
): Typed => ({
  product,
  revision,
  from: work === "warnings" ? lowAt : onShelf,
  ...before,
  ...typed,
});

/** Leaves out what isn't filled in, and what is as it was. For something new, "none" says something too. */
export const saidIn = (
  work: Work,
  numbers: Numbers,
  isCounted: (variant: string) => boolean,
): readonly (readonly [variant: string, typed: Typed])[] =>
  Object.entries(numbers).filter(([variant, { from, units, isEndless }]) => {
    if (work === "warnings") return units !== from;
    if (isEndless) return from !== null;
    if (work !== "count") return units !== null && units > 0;
    return units !== null && (units !== from || !isCounted(variant));
  });

/** The most that the Runtime takes at once. */
const mostAtOnce = 100;

type Asked =
  | { readonly ask: "stock.set_warnings"; readonly input: Question<"stock.set_warnings"> }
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
  {
    once,
    note,
    usual,
  }: { readonly once: string; readonly note: string; readonly usual: number | undefined },
): readonly Asked[] {
  const parts = Map.groupBy(said, (_, index) => Math.floor(index / mostAtOnce));
  if (work === "warnings" && usual !== undefined && !parts.size) parts.set(0, []);
  return [...parts].map(([part, some]): Asked => {
    if (work === "warnings")
      return {
        ask: "stock.set_warnings",
        input: {
          ...(part === 0 && usual !== undefined && { usual }),
          changes: some.map(([variant, { units }]) => ({ variant, lowAt: units })),
        },
      };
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
