import { wireMoney } from "@repo/definition/wire";

import type { Delivery } from "./data.ts";

type Price = Delivery["price"];
export type PricedBy = Price["by"];

/** A price while somebody writes it. An empty `upTo` in the last one is everything above. */
export interface Step {
  /** Tells it from the others while they come and go. */
  readonly key: string;
  readonly upTo: number | null;
  readonly price: number | null;
}

export const newStep = (): Step => ({ key: crypto.randomUUID(), upTo: null, price: null });

/** With the same key each time, so that nobody has changed anything as long as they typed nothing. */
export const firstStep = (price: number | null = null): Step => ({ key: "0", upTo: null, price });

/** The steps of a price. One price for every order is a single step. */
export function stepsOf(price: Price): readonly Step[] {
  if (price.by === "order") return [firstStep(price.price.$money[0])];
  const limits =
    price.by === "weight"
      ? price.steps.map(({ upTo }) => upTo)
      : price.steps.map(({ upTo }) => upTo?.$money[0] ?? null);
  return price.steps.map((step, index) => ({
    key: String(index),
    upTo: limits[index] ?? null,
    price: step.price.$money[0],
  }));
}

/** What the server takes. */
export function priceOf(
  by: PricedBy,
  steps: readonly Step[],
  gramsWithout: number,
  currency: string,
): Price {
  const money = (amount: number | null) => wireMoney(amount ?? 0, currency);
  if (by === "order") return { by, price: money(steps[0]?.price ?? null) };
  if (by === "weight") {
    const priced = steps.map(({ upTo, price }) => ({ upTo, price: money(price) }));
    return { by, steps: priced, gramsWithout };
  }
  const priced = steps.map(({ upTo, price }) => ({
    upTo: upTo === null ? null : money(upTo),
    price: money(price),
  }));
  return { by, steps: priced };
}
