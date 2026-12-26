/** Something that a buyer chose, such as a jumper in S and Moss. */
interface Chosen {
  readonly title: string;
  readonly options: { readonly [name: string]: string };
}

/** What a buyer would call it, such as "Moor jumper, S, Moss". */
export const nameOfThing = ({ title, options }: Chosen) =>
  [title, ...Object.values(options)].join(", ");

/** The same with how many, such as "Moor jumper, S, Moss × 2". */
export const describeThing = ({ quantity, ...thing }: Chosen & { readonly quantity: number }) =>
  quantity > 1 ? `${nameOfThing(thing)} × ${quantity}` : nameOfThing(thing);
