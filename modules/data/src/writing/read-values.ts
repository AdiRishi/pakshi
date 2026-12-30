import { newSecret } from "@repo/definition/values";
import { type Json } from "@repo/definition/wire";
import {
  keyOf,
  problemsIn,
  readAll,
  readGiven,
  refuseProblems,
  type Stored,
  textOf,
  toSlug,
} from "@repo/fields";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { Row } from "../contract/index.ts";
import { readTyped } from "../reading/links.ts";
import { fieldsOf, type Collection } from "../schema/layout.ts";
import type { Edit, NewRecord } from "./changes.ts";
import { refuseForeignFiles } from "./own-files.ts";

const readAddition = Schema.decodeUnknownOption(Schema.Struct({ add: Schema.Finite }));

interface Asked {
  readonly id: string;
  readonly values: Row;
  readonly accountId: string | null;
}

/**
 * Everything that a new record needs, from the values that somebody gives. `mine` is the account of
 * a visitor who writes only what is their own.
 */
export const readNew = Effect.fnUntraced(function* (
  collection: Collection,
  asked: Asked,
  mine: string | null = null,
) {
  const { name, definition } = collection;
  const fields = fieldsOf(definition);
  const { stored, uploads, problems } = yield* readAll(fields, asked.values);
  yield* refuseProblems(name, problems);
  if (mine !== null) yield* refuseForeignFiles(collection, mine, stored, uploads);
  const links = Object.entries(fields).flatMap(([field, options]) =>
    options.kind === "privateLink" ? [[keyOf(field, options), newSecret(20)] as const] : [],
  );
  const lead = yield* readTyped([stored]);
  const values: Stored = { ...lead(stored), ...Object.fromEntries(links) };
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

/** What an update changes, with numbers to add apart from values to set. */
export const readEdit = Effect.fnUntraced(function* (
  collection: Collection,
  asked: Row,
  mine: string | null,
) {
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
          { [field]: { kind: "number", decimals: options.decimals ?? 0 } },
          { [keyOf(field, options)]: addition.add },
        ),
      );
      add.set(field, addition.add);
    }
  }
  const { stored, uploads, problems, recheck } = yield* readGiven(
    fields,
    Object.fromEntries(set),
    "edit",
  );
  if (!recheck) yield* refuseProblems(name, problems);
  if (mine !== null) yield* refuseForeignFiles(collection, mine, stored, uploads);
  const lead = yield* readTyped([stored]);
  const edit = {
    version: crypto.randomUUID(),
    values: lead(stored),
    add,
    fields: Object.keys(asked),
  } satisfies Edit;
  return { edit, recheck };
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
