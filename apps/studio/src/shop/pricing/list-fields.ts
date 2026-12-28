/** The price of a variant has a field of its own, so that two people can change different ones. */
type PriceField = `price ${string}`;
export const fieldOf = (variant: string): PriceField => `price ${variant}`;
const isPriceField = (name: string): name is PriceField => name.startsWith("price ");

export interface ListValues {
  readonly name: string;
  readonly market: string | null;
  readonly group: string | null;
  readonly from: string | null;
  readonly until: string | null;
  /** In the smallest unit. `null` until somebody types it, and undefined for one that isn't in the list. */
  readonly [price: PriceField]: number | null | undefined;
}

/** What the list has now, also what still lacks a price. */
export const listed = (values: ListValues) =>
  Object.keys(values).flatMap((name) => {
    if (!isPriceField(name)) return [];
    const price = values[name];
    return price === undefined ? [] : [{ variant: name.slice("price ".length), price }];
  });
