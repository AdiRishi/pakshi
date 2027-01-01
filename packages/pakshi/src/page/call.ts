import { type Fields, inputsOf, type InputsOfForm } from "@repo/definition";
import { localeOfPage } from "@repo/definition/texts";
import type { Fields as InputFields, Value, ValueObject } from "@repo/module/site";

import type { Context } from "../calling/context.ts";
import { fieldDefinitions } from "../definition/collection-definitions.ts";
import type { FieldsOf, InputOf, InputProblems, Passed, WrittenInput } from "./input.ts";
import { readInput } from "./read-input.ts";

/** What the code of a site returns. Only the types know more. */
export type Returned = Value | object | void;

export type PageArgument<I> = Passed<FieldsOf<I>> & ValueObject;

/** Under this, a query or an action keeps what the plugin and the components need of it. */
export const about = Symbol.for("pakshi/page-function");

/** What the plugin and the components need of a query or an action. */
export interface Served<Kind extends "action" | "query" = "action" | "query"> {
  readonly kind: Kind;
  /** What the site calls it. The Vite plugin knows it, and says so once the file has loaded. */
  name?: string;
  /** Such as "src/classes.ts". */
  file?: string;
  /** Where a browser reaches it. */
  url?: string;
  /** Answers a browser. */
  readonly serve: (data: ValueObject | FormData | undefined) => Promise<Returned>;
}

/** What an action tells its form, during server rendering or after navigation. */
export interface ActionDescription {
  readonly turnstile?: string;
  readonly scriptsRequired?: string;
  readonly inputs: InputsOfForm;
  readonly signIn?: {
    readonly at: string;
    readonly first: string;
    readonly hasPrivateOrFile: boolean;
  };
}

export interface ServedWithInputs extends Served<"action"> {
  readonly describeForm: () => ActionDescription;
}

/**
 * The inputs for the fields of an action. With `signedIn`, a guest gets no further than the sign-in
 * page, and a program neither, so nobody has to look who wrote into them.
 */
export const inputsOfAction = (fields: Fields, signedIn: boolean): InputsOfForm => {
  const inputs = inputsOf(fields);
  if (!signedIn) return inputs;
  return Object.fromEntries(
    Object.entries(inputs).map(([name, { isFree: _isFree, ...input }]) => [name, input]),
  );
};

/** Read each call with the same fields that determine the input to `run`. */
export function pageInput<I extends WrittenInput>(
  input?: InputProblems<I>,
): {
  readonly fields: Fields;
  readonly read: (
    context: Context,
    given: ValueObject,
  ) => Promise<InputOf<FieldsOf<I>> & ValueObject>;
};
export function pageInput(input: InputFields = {}) {
  const fields = fieldDefinitions(input);
  for (const [name, field] of Object.entries(fields)) {
    if (!(field instanceof Object) || !("kind" in field) || typeof field.kind !== "string")
      throw new Error(`Describe ${name} in input with field, as in { ${name}: field.text() }.`);
    if ("visitor" in field && field.visitor !== "edit" && field.visitor !== undefined)
      throw new Error(
        `${name} in input has visitor: "${field.visitor}", but whoever calls it decides what they send. Leave ${name} out of input, and set it in run.`,
      );
    const inside = field.kind === "list" || field.kind === "group" ? field.fields : {};
    const file = Object.entries(inside).find(([, { kind }]) => kind === "file" || kind === "image");
    if (file)
      throw new Error(
        `${name}.${file[0]} in input is a file inside a ${field.kind}. Put it beside ${name}, as an input of its own.`,
      );
  }
  return {
    fields,
    read: (context: Context, given: ValueObject) => {
      const { reads, site } = context;
      return readInput(context, fields, given, {
        source: "control",
        locale: localeOfPage(reads, site.definition),
      });
    },
  };
}
