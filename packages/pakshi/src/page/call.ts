import type { FieldDefinition, Fields } from "@repo/definition";
import type { Value, ValueObject } from "@repo/module/site";

import { fieldDefinitions } from "../definition/collection-definitions.ts";
import type { WrittenInput } from "./input.ts";

/** What the code of a site returns. Only the types know more. */
export type Returned = Value | object | void;

/** The author's own function. The types that they see say what it gets. */
export type Run = (call: never) => Returned | PromiseLike<Returned>;

/** Under this, a query or an action keeps what the plugin and the components need of it. */
export const about = Symbol.for("pakshi/page-function");

/** What the plugin and the components need of a query or an action. */
export interface Served {
  readonly kind: "query" | "action";
  /** What the site calls it. The Vite plugin knows it, and says so once the file has loaded. */
  name?: string;
  /** Such as "src/classes.ts". */
  file?: string;
  /** Where a browser reaches it. */
  url?: string;
  /** Answers a browser. */
  readonly serve: (data: ValueObject | FormData | undefined) => Promise<Returned>;
}

/** On the server, a form also finds the fields there. They aren't in `Served`, whose types a site gets. */
export interface ServedWithFields extends Served {
  readonly fields: Fields;
}

/** The fields of an `input`. A file stands beside a list, because the page sends it by its name. */
export function fieldsOfInput(input: WrittenInput = {}): Fields {
  // SAFETY: The types only take fields, and code that isn't type-checked gets a sentence below.
  const fields = fieldDefinitions(input as { readonly [name: string]: FieldDefinition });
  for (const [name, field] of Object.entries(fields)) {
    if (!(field instanceof Object) || !("kind" in field) || typeof field.kind !== "string")
      throw new Error(`Describe ${name} in input with field, as in { ${name}: field.text() }.`);
    const inside = field.kind === "list" || field.kind === "group" ? field.fields : {};
    const file = Object.entries(inside).find(([, { kind }]) => kind === "file" || kind === "image");
    if (file)
      throw new Error(
        `${name}.${file[0]} in input is a file inside a ${field.kind}. Put it beside ${name}, as an input of its own.`,
      );
  }
  return fields;
}
