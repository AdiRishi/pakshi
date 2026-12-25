import type { Json } from "@repo/definition";

import type { Collection } from "../schema/layout.ts";
import { storedOr } from "../values/decode.ts";
import type { Stored } from "../values/encode.ts";
import { matches } from "./matches.ts";
import { showIfOf, testsOf } from "./tests.ts";

/**
 * Empties the values that `showIf` hides. They stay in the draft and in what is published, so they
 * come back when the field is shown again.
 */
export function withoutHidden(collection: Collection, stored: Stored): Stored {
  const read = (name: string): Json => {
    const found = collection.fields.get(name);
    return found && isShown(name) ? storedOr(name, found.field, stored) : null;
  };
  const isShown = (name: string) => {
    const showIf = showIfOf(collection, name);
    return !showIf || matches(testsOf(collection, showIf), read);
  };
  const hidden = [...collection.fields.values()].filter(({ name }) => !isShown(name));
  if (!hidden.length) return stored;
  return { ...stored, ...Object.fromEntries(hidden.map(({ key }) => [key, null])) };
}
