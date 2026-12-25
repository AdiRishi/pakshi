import type { Fields, Json } from "@repo/definition";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { Row } from "../contract/index.ts";
import { fieldsOf, keyOf, type Collection } from "../schema/layout.ts";
import { problemsIn } from "../values/check.ts";
import { storedOr } from "../values/decode.ts";
import { encode, refuseProblems, type Problem, type Stored } from "../values/encode.ts";
import { textOf } from "../values/scalars.ts";
import { toSlug } from "../values/slugs.ts";
import type { Edit, NewRecord } from "./changes.ts";

const newToken = () => crypto.getRandomValues(new Uint8Array(20)).toHex();

const readAddition = Schema.decodeUnknownOption(Schema.Struct({ add: Schema.Finite }));

/** Everything that a new record needs, from the values that somebody gives. */
export const readNew = Effect.fnUntraced(function* (
  collection: Collection,
  asked: { readonly id: string; readonly values: Row; readonly accountId: string | null },
) {
  const { name, definition } = collection;
  const fields = fieldsOf(definition);
  const { stored, problems } = yield* encode(name, fields, asked.values);
  const all: [string, Json][] = Object.entries(fields).map(([field, options]) => {
    const key = keyOf(field, options);
    if (options.kind === "privateLink") return [key, newToken()];
    // `null` is an answer, so the default doesn't replace it.
    return [key, key in stored ? (stored[key] ?? null) : storedOr(field, options, stored)];
  });
  const values: Stored = Object.fromEntries(all);
  yield* refuseProblems(name, [...problems, ...unseen(problems, problemsIn(name, fields, values))]);
  const generatedSlugs = Object.entries(fields).flatMap(([field, options]) => {
    if (options.kind !== "slug" || values[keyOf(field, options)] !== null) return [];
    const source = fields[options.from];
    const text = source ? textOf(values[keyOf(options.from, source)]) : "";
    return [[field, toSlug(text) || asked.id] as const];
  });
  return {
    id: asked.id,
    version: crypto.randomUUID(),
    values,
    generatedSlugs: new Map(generatedSlugs),
    accountId: asked.accountId,
    paymentId: null,
    hold: null,
  } satisfies NewRecord;
});

/** A value of the wrong kind isn't stored, and would be reported as missing as well. */
const unseen = (known: readonly Problem[], found: readonly Problem[]) =>
  found.filter(({ field }) => !known.some((problem) => problem.field === field));

/** What an update changes, with numbers to add apart from values to set. */
export const readEdit = Effect.fnUntraced(function* (collection: Collection, asked: Row) {
  const { name, definition } = collection;
  const fields = fieldsOf(definition);
  const add = new Map<string, number>();
  const set: [string, Json][] = [];
  for (const [field, value] of Object.entries(asked)) {
    const addition = Option.getOrUndefined(readAddition(value));
    const options = fields[field];
    if (!addition || options?.kind !== "number") set.push([field, value]);
    else {
      yield* refuseProblems(
        name,
        problemsIn(
          name,
          { [field]: { kind: "number", decimals: options.decimals ?? 0 } },
          { [keyOf(field, options)]: addition.add },
        ),
      );
      add.set(field, addition.add);
    }
  }
  const { stored, problems } = yield* encode(name, fields, Object.fromEntries(set));
  const given: Fields = Object.fromEntries(
    Object.entries(fields).filter(([field, options]) => keyOf(field, options) in stored),
  );
  yield* refuseProblems(name, [...problems, ...problemsIn(name, given, stored)]);
  return {
    version: crypto.randomUUID(),
    values: stored,
    add,
    fields: Object.keys(asked),
  } satisfies Edit;
});

/** The same values for a record that is there already. Reading them again would save files twice. */
export function editOf(
  { fields }: Collection,
  { version, values }: NewRecord,
  names: readonly string[],
): Edit {
  const given = names.flatMap((name) => {
    const key = fields.get(name)?.key;
    return key === undefined ? [] : [[key, values[key] ?? null] as const];
  });
  return { version, values: Object.fromEntries(given), add: new Map(), fields: names };
}
