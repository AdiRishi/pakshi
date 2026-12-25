import type { Fields, Json } from "@repo/definition";
import * as Effect from "effect/Effect";

import type { Row } from "../contract/index.ts";
import { findFiles } from "../reading/present.ts";
import { keyOf } from "../schema/layout.ts";
import { problemsIn } from "../values/check.ts";
import { decode, filesIn, storedOr } from "../values/decode.ts";
import { encode, type Stored } from "../values/encode.ts";
import { refuseProblems } from "../values/problems.ts";

/**
 * Checks values that somebody gives to one of the site's handlers, and gives them back as the handler
 * gets them: with the defaults, and `null` for what was left out. `name` is what they are for.
 */
export const fillIn = Effect.fnUntraced(function* (name: string, fields: Fields, given: Row) {
  const { stored, problems } = yield* readFields(fields, given);
  yield* refuseProblems(name, problems);
  const [filledIn = {}] = yield* showFields(fields, [stored]);
  return filledIn;
});

/** Reads values that belong to no collection, with the defaults of what is left out. */
export const readFields = Effect.fnUntraced(function* (fields: Fields, given: Row) {
  const { stored, problems } = yield* encode(fields, given);
  const whole: Stored = Object.fromEntries(
    Object.entries(fields).map(([name, field]): [string, Json] => {
      const key = keyOf(name, field);
      return [key, stored[key] ?? storedOr(name, field, stored)];
    }),
  );
  const known = new Set(problems.map(({ field }) => field));
  const more = problemsIn(fields, whole).filter(({ field }) => !known.has(field));
  return { stored: whole, problems: [...problems, ...more] };
});

/** The same values for whoever asks, with files that open for them. */
export const showFields = Effect.fnUntraced(function* (fields: Fields, all: readonly Stored[]) {
  const fileOf = yield* findFiles(all.flatMap((stored) => filesIn(fields, stored, true)));
  return all.map((stored) =>
    decode(fields, stored, { withPrivate: true, whole: true, fileOf }, true),
  );
});
