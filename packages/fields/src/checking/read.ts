import type { Fields } from "@repo/definition";
import * as Effect from "effect/Effect";

import { storedOr } from "../stored/decode.ts";
import { encode } from "../stored/encode.ts";
import { keyOf } from "../stored/keys.ts";
import type { Stored, StoredValue, Values } from "../stored/values.ts";
import { problemsIn } from "./check.ts";

/** Reads and checks the values that somebody changes. The other fields stay as they are. */
export const readGiven = Effect.fnUntraced(function* (
  fields: Fields,
  values: Values,
  mode?: "edit",
) {
  const { stored, uploads, problems } = yield* encode(fields, values, mode);
  const given: Fields = Object.fromEntries(
    Object.entries(fields).filter(([name, field]) => keyOf(name, field) in stored),
  );
  const assigned = problemsIn(given, stored);
  // Only a failed assignment needs the saved row. Encoding errors still stand.
  const recheck =
    mode === "edit" && assigned.length
      ? (before: Stored) => [...problems, ...problemsIn(given, stored, before)]
      : undefined;
  return { stored, uploads, problems: [...problems, ...assigned], recheck };
});

/** Reads and checks the values of something new, with the defaults of what is left out. */
export const readAll = Effect.fnUntraced(function* (fields: Fields, values: Values) {
  const { stored, uploads, problems } = yield* encode(fields, values);
  const all: Stored = Object.fromEntries(
    Object.entries(fields).map(([name, field]): [string, StoredValue] => {
      const key = keyOf(name, field);
      // `null` is an answer, so the default doesn't replace it.
      return [key, key in stored ? (stored[key] ?? null) : storedOr(name, field, stored)];
    }),
  );
  // A value of the wrong kind isn't stored, and would be reported as missing as well.
  const known = new Set(problems.map(({ field }) => field));
  const more = problemsIn(fields, all).filter(({ field }) => !known.has(field));
  return { stored: all, uploads, problems: [...problems, ...more] };
});
