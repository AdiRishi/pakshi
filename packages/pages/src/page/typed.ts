import * as Predicate from "effect/Predicate";

/** What a form sent under a name. A file under it counts as nothing. */
export const textIn = (form: FormData, name: string) => {
  const value = form.get(name);
  return Predicate.isString(value) ? value : "";
};
