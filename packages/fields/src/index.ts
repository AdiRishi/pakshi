import * as Predicate from "effect/Predicate";

export function storageKey(
  name: string,
  field: string | { readonly type: string; readonly key?: string },
) {
  return Predicate.isString(field) ? name : (field.key ?? name);
}
