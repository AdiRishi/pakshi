import type { Field, FieldOptions, Fields, Label, ListItem } from "./types.js";

function scalar<const Kind extends Field["type"]>(type: Kind) {
  type Options = Omit<Extract<Field, { type: Kind }>, "type">;
  return <const Settings extends Options>(
    options?: Settings,
  ): NoInfer<Settings> & { readonly type: Kind } => Object.assign({}, options, { type });
}

export const text = scalar("text");
export const integer = scalar("integer");
export const number = scalar("number");
export const boolean = scalar("boolean");
/** A calendar day without a time, written as "2026-12-24". */
export const date = scalar("date");
/** A moment in time. The SDK accepts and returns a `Date`. */
export const datetime = scalar("datetime");
export const media = scalar("media");
export const richText = scalar("richText");
/** A whole number of the currency's smallest unit, so £4.50 is `450`. */
export const money = scalar("money");

export function select<
  const Choices extends readonly [string, ...string[]],
  const Options extends FieldOptions & {
    readonly default?: NoInfer<Choices>[number];
    /** What staff read for an option, as in `{ noShow: "Did not come" }`. */
    readonly optionLabels?: { readonly [Option in NoInfer<Choices>[number]]?: Label };
    /** What staff read while nothing is chosen, such as "Everyone". */
    readonly emptyLabel?: Label;
  },
>(
  options: Choices,
  settings?: Options,
): NoInfer<Options> & { readonly type: "select"; readonly options: Choices } {
  return Object.assign({}, settings, { type: "select" as const, options });
}

/** Points at records in another collection of the same site. */
export function reference<
  const Name extends string,
  const Options extends FieldOptions & { readonly many?: boolean },
>(
  collection: Name,
  options?: Options,
): NoInfer<Options> & { readonly type: "reference"; readonly collection: Name } {
  return Object.assign({}, options, { type: "reference" as const, collection });
}

/** Several plain values, stored and replaced together. */
export function list<const Item extends ListItem, const Options extends FieldOptions>(
  of: Item,
  options?: Options,
): NoInfer<Options> & { readonly type: "list"; readonly of: Item } {
  return Object.assign({}, options, { type: "list" as const, of });
}

/** Fields that are edited and stored together. */
export function group<const Members extends Fields, const Options extends FieldOptions>(
  fields: Members,
  options?: Options,
): NoInfer<Options> & { readonly type: "group"; readonly fields: Members } {
  return Object.assign({}, options, { type: "group" as const, fields });
}

export function blocks<
  const Variants extends Readonly<Record<string, Fields>>,
  const Options extends FieldOptions,
>(
  blocks: Variants,
  options?: Options,
): NoInfer<Options> & { readonly type: "blocks"; readonly blocks: Variants } {
  return Object.assign({}, options, { type: "blocks" as const, blocks });
}
