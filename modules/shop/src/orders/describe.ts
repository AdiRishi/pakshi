import type { Address } from "../contract/index.ts";

/** What a buyer would call one thing of an order, such as "Moor jumper, S × 2". */
export const describeThing = ({
  title,
  options,
  quantity,
}: {
  readonly title: string;
  readonly options: { readonly [name: string]: string };
  readonly quantity: number;
}) => `${[title, ...Object.values(options)].join(", ")}${quantity > 1 ? ` × ${quantity}` : ""}`;

/** An address as somebody writes it on a parcel. */
export const addressLines = (address: Address, language: string) =>
  [
    address.line1,
    address.line2,
    [address.postcode, address.city].filter(Boolean).join(" "),
    address.region,
    new Intl.DisplayNames(language, { type: "region" }).of(address.country) ?? address.country,
  ].filter(Boolean);
