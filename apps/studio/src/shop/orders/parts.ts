import type { Order } from "../data.ts";

/** An address as somebody writes it on a parcel. */
export const addressLines = (
  { line1, line2, postcode, city, region, country }: NonNullable<Order["address"]>,
  nameOfCountry: (country: string) => string,
) =>
  [line1, line2, [postcode, city].filter(Boolean).join(" "), region, nameOfCountry(country)].filter(
    Boolean,
  );

/** The lines of which something is left, with how much. */
export const leftIn = ({ lines }: Pick<Order, "lines">) =>
  lines
    .map((line) => ({ ...line, left: line.quantity - line.returned }))
    .filter(({ left }) => left > 0);
