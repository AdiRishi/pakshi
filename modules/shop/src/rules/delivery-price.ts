import { plainNumber } from "@repo/definition/numbers";
import { exact } from "@repo/definition/numbers/server";
import * as Schema from "effect/Schema";

/** What the price of a delivery goes by: nothing, the grams of an order, or what its things cost. */
export const pricedBy = ["order", "weight", "value"] as const;

/** A price up to a weight or an amount, and with it. The last one can be for everything above. */
export const Step = Schema.Struct({ upTo: Schema.NullOr(Schema.Int), price: Schema.Int });
type Step = typeof Step.Type;

interface Parcel {
  readonly grams: number;
  /** What the things cost, after a code. */
  readonly worth: number;
}

interface Tariff {
  readonly by: (typeof pricedBy)[number];
  readonly steps: readonly Step[];
  /** What the things have to cost for a free delivery. `null` if it never is. */
  readonly freeFrom: number | null;
}

/** What a delivery costs. `null` if it takes nothing so heavy or so expensive. */
export function priceFor({ by, steps, freeFrom }: Tariff, { grams, worth }: Parcel) {
  const amount = by === "weight" ? grams : worth;
  const step =
    by === "order" ? steps[0] : steps.find(({ upTo }) => upTo === null || amount <= upTo);
  if (!step) return null;
  return freeFrom !== null && worth >= freeFrom ? 0 : step.price;
}

/** Whether each step goes further than the one before it. */
export const goUp = (steps: readonly Pick<Step, "upTo">[]) =>
  steps.length > 0 &&
  steps.every(({ upTo }, index) => {
    const before = index === 0 ? 0 : (steps[index - 1]?.upTo ?? Infinity);
    return upTo === null ? before !== Infinity : upTo > before;
  });

/** How heavy some things are. One without a weight counts as much as staff say, and never as nothing. */
export function weigh(
  things: readonly { readonly grams: number | null; readonly quantity: number }[],
  without: number,
) {
  const milligrams = exact(0).plus(
    ...things.map(({ grams, quantity }) =>
      exact(plainNumber(grams ?? without))
        .times(1000)
        .times(quantity)
        .rounded("half-up"),
    ),
  );
  // What can't be counted is nine million tonnes, which no limit takes.
  return (milligrams.fitting ?? Number.MAX_SAFE_INTEGER) / 1000;
}
