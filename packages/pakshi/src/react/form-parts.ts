import type { InputOfField, InputsOfForm } from "@repo/definition";
import type { Fields, KeptAs } from "@repo/module/site";
import type { ReactNode } from "react";

import type { Passed } from "../page/input.ts";
import type { Typed } from "../page/typed.ts";
import type { PageRefusalCode } from "../page/types.ts";
import type { RegisteredDefinition } from "../register.ts";

/** Values that have inputs of their own, such as the parts of an address. An amount and a day have one. */
type HasParts<V> = V extends
  | string
  | number
  | boolean
  | null
  | undefined
  | Date
  | File
  | readonly unknown[]
  | { readonly minorUnits: number }
  ? never
  : V;
type PartNames<K extends string, V> = [V] extends [never] ? never : `${K}.${keyof V & string}`;
type Given<V> = Exclude<V, null | undefined>;
/** Several of a choice. A list of anything else has no input of its own, and stands in `values`. */
type ManyNames<I> = {
  [K in keyof I & string]: Given<I[K]> extends readonly string[] ? K : never;
}[keyof I & string];
/** The names that inputs can have, such as "email" or "address.city". */
export type InputName<I> = keyof {
  [
    K in keyof I & string as Given<I[K]> extends readonly unknown[]
      ? never
      : `${K}` | PartNames<K, HasParts<I[K]>>
  ]: true;
};

/**
 * What an input gets from its field. All of it fits an `<input>`, a `<textarea>`, a `<select>` and the
 * components of ui-sdk. It has the `type` of an `<input>` too, which only the types leave out: a button
 * that stands in for a box has other ones.
 */
export interface InputAttributes {
  readonly name: string;
  readonly id: string;
  readonly required: boolean;
  readonly maxLength?: number;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number | "any";
  readonly accept?: string;
  readonly autoComplete?: string;
  readonly defaultValue?: string;
  readonly defaultChecked?: boolean;
  readonly "aria-invalid"?: true;
  readonly "aria-description"?: string;
}

/** What `<ActionForm>` and `<Form>` give to your inputs. */
export interface FormParts<I, Codes extends string = never> {
  /**
   * The attributes of one input, from its field: `<input {...form.field("email")} />`. It has the name,
   * the type, `required`, the limits and what the visitor typed last, and a screen reader says what is
   * wrong with it. For a label, use its ID: `<label htmlFor={form.field("email").id}>`. For a choice of
   * several, use `option`.
   */
  field(name: InputName<I>): InputAttributes;
  /**
   * The same for one radio button or one box of a choice, with its value:
   * `<input {...form.option("size", "Large")} />`.
   */
  option(
    name: InputName<I> | ManyNames<I>,
    value: string,
  ): InputAttributes & { readonly value: string };
  /** What is wrong with each input, in the visitor's language. Show it beside the input. */
  readonly errors: { readonly [K in InputName<I> | ManyNames<I>]?: string };
  /**
   * Why nothing was saved, when no single input is to blame: "This class is full." What you don't show
   * of this and of `errors` stands below your inputs.
   */
  readonly refused: { readonly code: PageRefusalCode | Codes; readonly message: string } | null;
  readonly pending: boolean;
  /**
   * Whether it has just worked, for a form that stays: `<output>{form.done && "Saved."}</output>`. A
   * screen reader says what comes into an `<output>` that is there already.
   */
  readonly done: boolean;
}
export type FormChildren<I, Codes extends string = never> = (
  form: FormParts<I, Codes>,
) => ReactNode;

type Data = RegisteredDefinition["data"];
type IsForm<C> = C extends { readonly made: infer Made }
  ? "form" extends Made
    ? true
    : false
  : false;
/** The collections made with `form()`. */
export type FormName = {
  [N in keyof Data & string]: IsForm<Data[N]> extends true ? N : never;
}[keyof Data & string];
export type FormInput<N> = N extends keyof Data
  ? Data[N] extends { readonly fields: infer F extends Fields }
    ? Passed<Omit<F, KeptAs<"hidden", F>>>
    : never
  : never;

/** The same for any form, before the types of a site narrow it. */
export interface AnyFormParts {
  field(name: string): InputAttributes;
  option(name: string, value: string): InputAttributes & { readonly value: string };
  readonly errors: { readonly [name: string]: string };
  readonly refused: { readonly code: string; readonly message: string } | null;
  readonly pending: boolean;
  readonly done: boolean;
}

interface FormState {
  /** For the IDs of its inputs. */
  readonly id: string;
  readonly inputs: InputsOfForm;
  /** The names in `values`. */
  readonly fixed: readonly string[];
  /** What stood in it when somebody sent it, before this page or before they signed in. */
  readonly typed: Typed | null;
  readonly errors: { readonly [name: string]: string };
  readonly refused: AnyFormParts["refused"];
  readonly pending: boolean;
  readonly done: boolean;
}

const isIn = (start: InputOfField["start"], value: string) =>
  Array.isArray(start) ? start.includes(value) : start === value;

/** Makes what the children get, and remembers which mistakes they have looked at. */
export function partsOf({ id, inputs, fixed, typed, errors, refused, pending, done }: FormState) {
  const shown = new Set<string>();
  const attributes = (name: string): InputAttributes & Pick<InputOfField, "type"> => {
    const known = inputs[name];
    if (!known)
      throw new Error(
        `This form has no input "${name}". It has ${Object.keys(inputs).join(", ")}.`,
      );
    if (fixed.includes(name.split(".")[0] ?? name))
      throw new Error(
        `"${name}" is in values, for what nobody types. To begin with a text in the input, leave it out there and write defaultValue on the input.`,
      );
    const { start: _start, multiple: _multiple, isFree: _isFree, ...rest } = known;
    const error = errors[name];
    return {
      ...rest,
      name,
      id: `${id}-${name}`,
      ...(error !== undefined && { "aria-invalid": true, "aria-description": error }),
    };
  };
  const parts: AnyFormParts = {
    field(name) {
      const { start, multiple } = inputs[name] ?? {};
      const known = attributes(name);
      if (multiple)
        throw new Error(
          `"${name}" takes several. Write a box for each, with form.option("${name}", "...").`,
        );
      if (known.type === "file") return known;
      if (known.type === "checkbox")
        return { ...known, defaultChecked: typed ? name in typed : start === true };
      const text = typed ? typed[name]?.[0] : start;
      return typeof text === "string" ? { ...known, defaultValue: text } : known;
    },
    option(name, value) {
      const known = attributes(name);
      return {
        ...known,
        id: `${known.id}-${value}`,
        type: inputs[name]?.multiple ? "checkbox" : "radio",
        value,
        defaultChecked: typed
          ? typed[name]?.includes(value) === true
          : isIn(inputs[name]?.start, value),
      };
    },
    errors: Object.defineProperties(
      {},
      Object.fromEntries(
        Object.entries(errors).map(([name, message]) => [
          name,
          {
            enumerable: true,
            get() {
              shown.add(name);
              return message;
            },
          },
        ]),
      ),
    ),
    get refused() {
      shown.add("");
      return refused;
    },
    pending,
    done,
  };
  return {
    parts,
    /** What the children didn't look at, so that nothing goes wrong in silence. */
    unseen: () => [
      ...(refused && !shown.has("") ? [refused.message] : []),
      ...Object.keys(errors).flatMap((name) => (shown.has(name) ? [] : [errors[name] ?? ""])),
    ],
  };
}
