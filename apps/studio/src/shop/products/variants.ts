import type { Json } from "@repo/definition/wire";

import { readImage, readItems, readText, type Item } from "../../fields/values.ts";

/** What a product comes in, such as Size with S and M, in the order that buyers see. */
export interface Choice {
  readonly name: string;
  readonly values: readonly string[];
}

export interface Option {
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

/** A variant keeps its identity when its options are listed in a different order. */
export const optionKey = (options: readonly Option[]) =>
  JSON.stringify(options.map(({ name, value }) => JSON.stringify([name, value])).toSorted());

export const optionLabel = (options: readonly Option[]) =>
  options.map(({ value }) => (/[",]/u.test(value) ? JSON.stringify(value) : value)).join(", ");

/** Such as "S, Moss". Empty for a product that comes in one kind. */
export const nameOfVariant = (variant: Item) => optionLabel(optionsOf(variant));

const groupOptions = (options: readonly Option[]): readonly Choice[] =>
  [...Map.groupBy(options, ({ name }) => name)].map(([name, all]) => ({
    name,
    values: [...new Set(all.map(({ value }) => value))],
  }));

const choicesOf = (variants: readonly Item[]) => groupOptions(variants.flatMap(optionsOf));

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
    optionKey(optionsOf(variant).filter((option) => option.name !== name)),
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

export const sameOptions = (one: readonly Item[], other: readonly Item[]) =>
  one.length === other.length &&
  one.every((variant, index) => {
    const next = other[index];
    return (
      next?.id === variant.id &&
      (variant.options === next.options ||
        JSON.stringify(optionsOf(variant)) === JSON.stringify(optionsOf(next)))
    );
  });

/** Undo a removal only while the same choices remain. Keep later edits to the surviving rows. */
export function restore(
  now: readonly Item[],
  before: readonly Item[],
  after: readonly Item[],
): readonly Item[] {
  if (!sameOptions(now, after)) return now;
  const current = new Map(now.map((variant) => [variant.id, variant]));
  return before.map((old) => {
    const latest = current.get(old.id);
    return latest ? { ...latest, options: old.options ?? null } : old;
  });
}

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

/** Above a small grid, staff pick one combination instead of reading a button per gap. */
const shortcutLimit = 24;

export function variantGrid(variants: readonly Item[]) {
  const rows = variants.map(optionsOf);
  const choices = groupOptions(rows.flat());
  const known = new Set(rows.filter((row) => row.length === choices.length).map(optionKey));
  const offered = (options: readonly Option[]) => known.has(optionKey(options));
  const total = choices.reduce((size, choice) => size * choice.values.length, 1);
  if (!choices.length || total === known.size) return { choices, shortcuts: [] };
  if (total > shortcutLimit) return { choices, shortcuts: null, offered };
  const all = choices.reduce<readonly (readonly Option[])[]>(
    (made, { name, values }) =>
      made.flatMap((options) => values.map((value) => [...options, { name, value }])),
    [[]],
  );
  return { choices, shortcuts: all.filter((options) => !offered(options)) };
}

/** The one of these that has the most in common with something. */
function mostLike(variants: readonly Item[], options: readonly Option[]) {
  const alike = (variant: Item) =>
    options.filter(({ name, value }) => valueOf(variant, name) === value).length;
  return variants.toSorted((one, other) => alike(other) - alike(one))[0];
}

/** Offers one of those again. */
export function addMissing(variants: readonly Item[], options: readonly Option[]): readonly Item[] {
  const like = mostLike(variants, options);
  if (!like) return variants;
  const added = withOptions(
    { ...like, id: crypto.randomUUID(), sku: null, barcode: null, image: null },
    options,
  );
  return arrange([...variants, added], choicesOf(variants));
}

/** The variants that weren't there before, each with the one that it is most like. */
export const addedTo = (
  before: readonly Item[],
  now: readonly Item[],
): readonly (readonly [added: string, like: string])[] =>
  now.flatMap((variant) => {
    if (before.some(({ id }) => id === variant.id)) return [];
    const like = mostLike(before, optionsOf(variant));
    return like ? [[variant.id, like.id] as const] : [];
  });
