import type { Fields } from "@repo/definition";
import {
  decode,
  encode,
  filesIn,
  findFiles,
  keyOf,
  problemsIn,
  refuseProblems,
  type Stored,
  storedOr,
  type StoredValue,
} from "@repo/fields";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { Row } from "../contract/index.ts";
import { readLinks } from "../reading/links.ts";
import { checkLinks } from "../reading/references.ts";

/**
 * Checks values that somebody gives to one of the site's handlers, and gives them back as the handler
 * gets them: with the defaults, and `null` for what was left out. `name` is what they are for.
 */
export const fillIn = Effect.fnUntraced(function* (name: string, fields: Fields, given: Row) {
  const { stored, problems } = yield* readFields(fields, given);
  yield* refuseProblems(name, problems);
  yield* checkLinks(fields, stored);
  const [filledIn = {}] = yield* showFields(fields, [stored]);
  return filledIn;
});

/** Reads values that belong to no collection, with the defaults of what is left out. */
export const readFields = Effect.fnUntraced(function* (fields: Fields, given: Row) {
  const { stored, problems } = yield* encode(fields, given);
  const whole: Stored = Object.fromEntries(
    Object.entries(fields).map(([name, field]): [string, StoredValue] => {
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
  const { staff, release } = yield* Call;
  const leadsTo = (yield* readLinks(all))(staff?.language ?? release.definition.languages[0]);
  return all.map((stored) =>
    decode(fields, stored, { withPrivate: true, whole: true, fileOf, leadsTo }, true),
  );
});
