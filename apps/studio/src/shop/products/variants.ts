import type { Json } from "@repo/definition/wire";

import { readImage, readItems, readMoney, readText, type Item } from "../../fields/values.ts";

/** What a product comes in, such as Size with S and M, in the order that buyers see. */
export interface Choice {
  readonly name: string;
  readonly values: readonly string[];
}

interface Option {
  readonly name: string;
  readonly value: string;
}

/** What makes a variant, such as Size: S and Colour: Moss. */
const optionsOf = ({ options }: Item): readonly Option[] =>
  readItems(options).map(({ name, value }) => ({
    name: readText(name) ?? "",
    value: readText(value) ?? "",
  }));

const valueOf = (variant: Item, name: string) =>
  optionsOf(variant).find((option) => option.name === name)?.value;

const withOptions = (variant: Item, options: readonly Option[]): Item => ({
  ...variant,
  options: options.map((option) => ({ id: crypto.randomUUID(), ...option })),
});

/** Such as "S, Moss". Empty for a product that comes in one kind. */
export const nameOfVariant = (variant: Item) =>
  optionsOf(variant)
    .map(({ value }) => value)
    .join(", ");

export const choicesOf = (variants: readonly Item[]): readonly Choice[] =>
  [...Map.groupBy(variants.flatMap(optionsOf), ({ name }) => name)].map(([name, all]) => ({
    name,
    values: [...new Set(all.map(({ value }) => value))],
  }));

/** Puts them in the order of their choices: every colour of S, and then every colour of M. */
function arrange(variants: readonly Item[], choices: readonly Choice[]) {
  const placeIn = ({ name, values }: Choice, variant: Item) =>
    values.indexOf(valueOf(variant, name) ?? "");
  return variants.toSorted((one, other) => {
    const first = choices.find((choice) => placeIn(choice, one) !== placeIn(choice, other));
    return first ? placeIn(first, one) - placeIn(first, other) : 0;
  });
}

/** The variants that are the same but for one choice, such as all colours of S. */
const groupsWithout = (variants: readonly Item[], name: string) => [
  ...Map.groupBy(variants, (variant) =>
    JSON.stringify(
      optionsOf(variant)
        .filter((option) => option.name !== name)
        .map((option) => [option.name, option.value]),
    ),
  ).values(),
];

/** The same picture in all sizes of a colour also fits the next size. */
const sharedPicture = (variants: readonly Item[]): Json => {
  const [first, ...others] = variants;
  const id = readImage(first?.image)?.id;
  return id !== undefined &&
    others.length > 0 &&
    others.every(({ image }) => readImage(image)?.id === id)
    ? (first?.image ?? null)
    : null;
};

/**
 * Offers one more value, such as XL, in everything that the product comes in already. The first
 * value of a new choice goes to the variants that are there, so they keep their stock.
 */
export function addValue(variants: readonly Item[], name: string, value: string): readonly Item[] {
  const choices = choicesOf(variants);
  const choice = choices.find((one) => one.name === name);
  if (!choice)
    return variants.map((variant) =>
      withOptions(variant, [...optionsOf(variant), { name, value }]),
    );
  if (choice.values.includes(value)) return variants;
  const added = groupsWithout(variants, name).flatMap((group) => {
    const [like] = group;
    if (!like) return [];
    const options = optionsOf(like).map((one) => (one.name === name ? { name, value } : one));
    return withOptions(
      { ...like, id: crypto.randomUUID(), sku: null, barcode: null, image: sharedPicture(group) },
      options,
    );
  });
  return arrange(
    [...variants, ...added],
    choices.map((one) => (one === choice ? { name, values: [...one.values, value] } : one)),
  );
}

/** Takes a whole choice away. Of each kind that is left, the first one stays. */
export const removeChoice = (variants: readonly Item[], name: string): readonly Item[] =>
  groupsWithout(variants, name).flatMap(([first]) =>
    first
      ? withOptions(
          first,
          optionsOf(first).filter((option) => option.name !== name),
        )
      : [],
  );

export function removeValue(
  variants: readonly Item[],
  name: string,
  value: string,
): readonly Item[] {
  const left = variants.filter((variant) => valueOf(variant, name) !== value);
  return left.length ? left : removeChoice(variants, name);
}

/** Two choices or two values with the same name would be one, so that changes nothing. */
export function renameChoice(
  variants: readonly Item[],
  name: string,
  next: string,
): readonly Item[] {
  if (choicesOf(variants).some((choice) => choice.name === next)) return variants;
  return variants.map((variant) =>
    withOptions(
      variant,
      optionsOf(variant).map((one) => (one.name === name ? { ...one, name: next } : one)),
    ),
  );
}

export function renameValue(
  variants: readonly Item[],
  name: string,
  value: string,
  next: string,
): readonly Item[] {
  if (variants.some((variant) => valueOf(variant, name) === next)) return variants;
  return variants.map((variant) =>
    valueOf(variant, name) === value
      ? withOptions(
          variant,
          optionsOf(variant).map((one) => (one.name === name ? { name, value: next } : one)),
        )
      : variant,
  );
}

/** Moves a value one place to the front or to the back. */
export function moveValue(
  variants: readonly Item[],
  name: string,
  value: string,
  by: -1 | 1,
): readonly Item[] {
  const choices = choicesOf(variants).map((choice) => {
    if (choice.name !== name) return choice;
    const at = choice.values.indexOf(value);
    const to = at + by;
    if (to < 0 || to >= choice.values.length) return choice;
    return { name, values: choice.values.toSpliced(at, 1).toSpliced(to, 0, value) };
  });
  return arrange(variants, choices);
}

/** Brings back what somebody removed, and leaves what they changed since. */
export const restore = (now: readonly Item[], before: readonly Item[]): readonly Item[] => [
  ...before.map((old) => {
    const latest = now.find(({ id }) => id === old.id);
    return latest ? { ...latest, options: old["options"] ?? null } : old;
  }),
  ...now.filter(({ id }) => before.every((old) => old.id !== id)),
];

/** Whether prices of this kind are others now, or gone. */
export const hasLost = (
  before: readonly Item[],
  now: readonly Item[],
  kind: "price" | "was",
): boolean =>
  before.some((old) => {
    const price = readMoney(old[kind]);
    const latest = readMoney(now.find(({ id }) => id === old.id)?.[kind]);
    return price !== undefined && price[0] !== latest?.[0];
  });

/** Brings back the prices of one kind that somebody wrote over, for what is still there. */
export const restorePrices = (
  now: readonly Item[],
  before: readonly Item[],
  kind: "price" | "was",
): readonly Item[] =>
  now.map((variant) => {
    const old = before.find(({ id }) => id === variant.id);
    return old ? { ...variant, [kind]: old[kind] ?? null } : variant;
  });

/** Whether a variant that has a price is gone. */
export const losesPrice = (before: readonly Item[], now: readonly Item[]) =>
  before.some(
    ({ id, price, was }) =>
      ((price ?? null) !== null || (was ?? null) !== null) && now.every((one) => one.id !== id),
  );

/** What somebody made of the variants who may not write what a new one costs. */
export const withoutNewPrices = (before: readonly Item[], now: readonly Item[]): readonly Item[] =>
  now.map((variant) =>
    before.some(({ id }) => id === variant.id) ? variant : { ...variant, price: null, was: null },
  );

export const setPicture = (
  variants: readonly Item[],
  name: string,
  value: string,
  image: Json,
): readonly Item[] =>
  variants.map((variant) => (valueOf(variant, name) === value ? { ...variant, image } : variant));

/** The picture of everything with this value, if all of it has the same one. */
export function pictureOf(variants: readonly Item[], name: string, value: string) {
  const [first, ...others] = variants
    .filter((variant) => valueOf(variant, name) === value)
    .map(({ image }) => readImage(image));
  return others.every((image) => image?.id === first?.id) ? first : undefined;
}

/** What the choices allow and nobody can buy, because somebody removed it. */
export function missingIn(variants: readonly Item[]): readonly (readonly Option[])[] {
  const choices = choicesOf(variants);
  if (!choices.length) return [];
  const all = choices.reduce<readonly (readonly Option[])[]>(
    (made, { name, values }) =>
      made.flatMap((options) => values.map((value) => [...options, { name, value }])),
    [[]],
  );
  const known = new Set(variants.map(nameOfVariant));
  return all.filter((options) => !known.has(options.map(({ value }) => value).join(", ")));
}

/** Offers one of those again, at the price of whatever is most like it. */
export function addMissing(variants: readonly Item[], options: readonly Option[]): readonly Item[] {
  const alike = (variant: Item) =>
    options.filter(({ name, value }) => valueOf(variant, name) === value).length;
  const [like] = variants.toSorted((one, other) => alike(other) - alike(one));
  if (!like) return variants;
  const added = withOptions(
    { ...like, id: crypto.randomUUID(), sku: null, barcode: null, image: null },
    options,
  );
  return arrange([...variants, added], choicesOf(variants));
}
