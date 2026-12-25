import { useTranslation } from "react-i18next";

import type { Tone } from "../components/mark.tsx";
import type { OrderStatus } from "./data.ts";

interface Thing {
  readonly title: string;
  readonly options: { readonly [name: string]: string };
}

/** What a buyer would call it, such as "Moor jumper, S, Moss". */
export const nameOfThing = ({ title, options }: Thing) =>
  [title, ...Object.values(options)].join(", ");

export const countOf = (things: readonly { readonly quantity: number }[]) =>
  things.reduce((sum, { quantity }) => sum + quantity, 0);

/** Gives a function that lists some things in a sentence, such as "Moor jumper, S × 2 and Scarf". */
export function useThings() {
  const { i18n } = useTranslation();
  const list = new Intl.ListFormat(i18n.language);
  return (things: readonly (Thing & { readonly quantity: number })[]) =>
    list.format(
      things.map((thing) =>
        thing.quantity > 1 ? `${nameOfThing(thing)} × ${thing.quantity}` : nameOfThing(thing),
      ),
    );
}

/** Gives a function that names a country, such as "France". */
export function useCountryName() {
  const { i18n } = useTranslation();
  const names = new Intl.DisplayNames([i18n.language], { type: "region" });
  return (country: string) => names.of(country) ?? country;
}

export const statusTones: Record<OrderStatus, Tone> = {
  paid: "attention",
  ready: "waiting",
  sent: "good",
  collected: "good",
  cancelled: "off",
};
