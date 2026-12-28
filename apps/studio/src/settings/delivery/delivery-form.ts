import { wireMoney } from "@repo/definition/wire";

import type { Question } from "../../api.ts";
import type { Delivery } from "./data.ts";
import { firstStep, type PricedBy, priceOf, type Step, stepsOf } from "./steps.ts";

type Translated = Delivery["name"];

/** A method while somebody writes it. */
export interface Values {
  how: "send" | "collect";
  name: Translated;
  help: Translated;
  /** From where it leaves, or where buyers collect it. */
  location: string | null;
  goesTo: readonly string[];
  notTo: readonly string[];
  /** `null` for a driver of the shop, or a parcel that somebody books elsewhere. */
  courier: string | null;
  service: string;
  box: string | null;
  charge: NonNullable<Delivery["carrier"]>["charge"];
  by: PricedBy;
  steps: readonly Step[];
  gramsWithout: number | null;
  /** As somebody types them, with commas between them. */
  notFor: string;
  freeFrom: number | null;
}

export interface Beginning {
  /** Countries and zones. */
  readonly goesTo: readonly string[];
  /** Buyers collect it there. */
  readonly location: string | null;
}

/** What is stored, or what a new method starts with. */
export const valuesOf = (delivery: Delivery | undefined, begin: Beginning): Values => ({
  how: (delivery ? delivery.collects : begin.location !== null) ? "collect" : "send",
  name: delivery?.name ?? {},
  help: delivery?.help ?? {},
  location: delivery ? (delivery.location ?? null) : begin.location,
  goesTo: begin.goesTo,
  notTo: delivery?.notTo ?? [],
  courier: delivery?.carrier?.courier ?? null,
  service: delivery?.carrier?.service ?? "",
  box: delivery?.carrier?.box ?? null,
  charge: delivery?.carrier?.charge ?? "tariff",
  by: delivery?.price.by ?? "order",
  steps: delivery ? stepsOf(delivery.price) : [firstStep()],
  gramsWithout:
    delivery?.carrier?.gramsWithout ??
    (delivery?.price.by === "weight" ? delivery.price.gramsWithout : null),
  freeFrom: delivery?.freeFrom?.$money[0] ?? null,
  notFor: delivery?.notFor.join(", ") ?? "",
});

/** Whether the buyer pays what the courier asks for, whatever the steps say. */
export const paysCourier = ({ how, courier, charge }: Values) =>
  how === "send" && courier !== null && charge === "carrier";

/** What costs nothing can't become free. */
export const isAlwaysFree = (values: Values) =>
  !paysCourier(values) && values.by === "order" && values.steps[0]?.price === 0;

export const withoutEmpty = (texts: Translated): Translated =>
  Object.fromEntries(Object.entries(texts).filter(([, text]) => text.trim() !== ""));

/** What the server takes. */
export function methodOf(
  values: Values,
  currency: string,
): Omit<Question<"shop.save_delivery">, "id" | "market"> {
  const { courier, service, box, charge, by, steps, freeFrom } = values;
  const collects = values.how === "collect";
  const gramsWithout = values.gramsWithout ?? 0;
  return {
    name: withoutEmpty(values.name),
    help: withoutEmpty(values.help),
    goesTo: collects ? [] : values.goesTo,
    notTo: collects ? [] : values.notTo,
    collects,
    location: values.location,
    carrier:
      collects || courier === null
        ? null
        : { courier, service, box: box ?? "", gramsWithout, charge },
    price: priceOf(by, steps, gramsWithout, currency),
    freeFrom: isAlwaysFree(values) || freeFrom === null ? null : wireMoney(freeFrom, currency),
    notFor: collects ? [] : values.notFor.split(","),
  };
}
