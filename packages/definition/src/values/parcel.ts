/** Something that a buyer chose, such as a jumper in S and Moss. */
interface Chosen {
  readonly title: string;
  readonly options: { readonly [name: string]: string };
}

/** Quote values such as "Blue, Grey" so they read as a single choice. */
export const optionLabel = (values: readonly string[]) =>
  values.map((value) => (/[",]/u.test(value) ? JSON.stringify(value) : value)).join(", ");

/** Shows the chosen values, optionally after the product title, such as "Moor jumper, S, Moss". */
export const variantLabel = (options: Chosen["options"], title?: string) =>
  [title, optionLabel(Object.values(options))].filter(Boolean).join(", ");

export const nameOfThing = ({ title, options }: Chosen) => variantLabel(options, title);

/** The same with how many, such as "Moor jumper, S, Moss × 2". */
export const describeThing = ({ quantity, ...thing }: Chosen & { readonly quantity: number }) =>
  quantity > 1 ? `${nameOfThing(thing)} × ${quantity}` : nameOfThing(thing);
