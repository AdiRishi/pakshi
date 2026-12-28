import { wireMoney } from "@repo/definition/wire";

import type { Question } from "../../api.ts";
import type { Delivery } from "./data.ts";
import { firstStep, type PricedBy, priceOf, type Step, stepsOf } from "./steps.ts";

type Translated = Delivery["name"];

/** Belongs together, because each courier has its own services. */
export interface CarrierDraft {
  readonly courier: string;
  readonly service: string;
  readonly box: string | null;
  readonly charge: NonNullable<Delivery["carrier"]>["charge"];
}
/** Belongs together, because a limit in grams is no amount. */
interface PriceDraft {
  readonly by: PricedBy;
  readonly steps: readonly Step[];
}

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
  carrier: CarrierDraft | null;
  price: PriceDraft;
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

const draftOf = (carrier: Delivery["carrier"]): CarrierDraft | null => {
  if (!carrier) return null;
  const { courier, service, box, charge } = carrier;
  return { courier, service, box, charge };
};

/** What is stored, or what a new method starts with. */
export const valuesOf = (delivery: Delivery | undefined, begin: Beginning): Values => ({
  how: (delivery ? delivery.collects : begin.location !== null) ? "collect" : "send",
  name: delivery?.name ?? {},
  help: delivery?.help ?? {},
  location: delivery ? (delivery.location ?? null) : begin.location,
  goesTo: delivery?.goesTo ?? begin.goesTo,
  notTo: delivery?.notTo ?? [],
  carrier: draftOf(delivery?.carrier),
  price: {
    by: delivery?.price.by ?? "order",
    steps: delivery ? stepsOf(delivery.price) : [firstStep()],
  },
  gramsWithout:
    delivery?.carrier?.gramsWithout ??
    (delivery?.price.by === "weight" ? delivery.price.gramsWithout : null),
  freeFrom: delivery?.freeFrom?.$money[0] ?? null,
  notFor: delivery?.notFor.join(", ") ?? "",
});

/** Whether the buyer pays what the courier asks for, whatever the steps say. */
export const paysCourier = ({ how, carrier }: Values) =>
  how === "send" && carrier?.charge === "carrier";

/** What costs nothing can't become free. */
export const isAlwaysFree = (values: Values) =>
  !paysCourier(values) && values.price.by === "order" && values.price.steps[0]?.price === 0;

export const withoutEmpty = (texts: Translated): Translated =>
  Object.fromEntries(Object.entries(texts).filter(([, text]) => text.trim() !== ""));

/** What the server takes. */
export function methodOf(
  values: Values,
  currency: string,
): Omit<Question<"shop.save_delivery">, "id" | "market" | "revision"> {
  const { carrier, price, freeFrom } = values;
  const collects = values.how === "collect";
  const gramsWithout = values.gramsWithout ?? 0;
  return {
    name: withoutEmpty(values.name),
    help: withoutEmpty(values.help),
    goesTo: collects ? [] : values.goesTo,
    notTo: collects ? [] : values.notTo,
    collects,
    location: values.location,
    carrier: collects || !carrier ? null : { ...carrier, box: carrier.box ?? "", gramsWithout },
    price: priceOf(price.by, price.steps, gramsWithout, currency),
    freeFrom: isAlwaysFree(values) || freeFrom === null ? null : wireMoney(freeFrom, currency),
    notFor: collects ? [] : values.notFor.split(","),
  };
}
