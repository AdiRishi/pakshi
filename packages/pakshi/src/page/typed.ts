import { type Fields, inputsOf } from "@repo/definition";

import type { Sent } from "./action.ts";

/** What stands in the inputs of a form. Files aren't in it, because no page can fill one in. */
export interface Typed {
  readonly [name: string]: readonly string[];
}

/** A form that a browser sent without JavaScript, and what came of it. */
export interface PostedForm {
  /** Where the action is. */
  readonly action: string;
  /** What the form adds to it that nobody types. It tells one form of the same action from another. */
  readonly fixed: string;
  typed: Typed;
  /** `null` until the action has run. */
  sent: Sent | null;
}

/** Without the private ones, also inside of a group. */
const openFields = (fields: Fields): Fields =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) => {
      if ("private" in field && field.private) return [];
      return [
        [name, field.kind === "group" ? { ...field, fields: openFields(field.fields) } : field],
      ];
    }),
  );

export const openInputs = (fields: Fields) => Object.keys(inputsOf(openFields(fields)));

/** What may stand in the page again. Whoever sends something that the action doesn't know never sees it there. */
export const typedIn = (form: FormData, names: readonly string[]): Typed =>
  Object.fromEntries(
    names
      .filter((name) => form.has(name))
      .map((name) => [name, form.getAll(name).filter((value) => typeof value === "string")]),
  );
