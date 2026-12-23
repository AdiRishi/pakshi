import type { Collection, Field, FieldOptions, Fields } from "@repo/content-contract/site";

function scalar<const Kind extends Field["type"]>(type: Kind) {
  type Options = Omit<Extract<Field, { type: Kind }>, "type">;
  return <const Settings extends Options>(
    options?: Settings,
  ): NoInfer<Settings> & { readonly type: Kind } => Object.assign({}, options, { type });
}

export const text = scalar("text");
export const number = scalar("number");
export const boolean = scalar("boolean");
export const datetime = scalar("datetime");
export const media = scalar("media");
export const richText = scalar("richText");

export function reference<
  const Name extends string,
  const Options extends FieldOptions & { readonly many?: boolean },
>(
  collection: Name,
  options?: Options,
): NoInfer<Options> & { readonly type: "reference"; readonly collection: Name } {
  return Object.assign({}, options, { type: "reference" as const, collection });
}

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

export function collection<const Definition extends Collection>(
  definition: Definition & {
    readonly indexes?: readonly (readonly (keyof Definition["fields"] & string)[])[];
  },
): Definition {
  return definition;
}
