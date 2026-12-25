import type { Json } from "@repo/definition";
import { Call, Database, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { refusalFor } from "../fields/faults.ts";
import { accountFields, type AccountField } from "../fields/kinds.ts";
import { readValues, StoredFields, valueOf, type Stored } from "../fields/values.ts";
import { readName, refuseUnknown, useFiles } from "./create.ts";
import { describeRow, findById, type AccountRow } from "./rows.ts";

const tries = 20;
const changed = "accounts changed";
const encode = (stored: Stored) => Effect.orDie(Schema.encodeEffect(StoredFields)(stored));

/**
 * Saves what `change` makes of an account, only if nobody else changed it since it was read. If
 * somebody did, it starts again, so that every `{ add }` counts and no file is lost.
 */
export const saveAccount = Effect.fnUntraced(function* <E, R>(
  id: string,
  change: (before: AccountRow) => Effect.Effect<Pick<AccountRow, "name" | "fields">, E, R>,
) {
  const { sql, batch, guard } = yield* Database;
  for (let attempt = 0; attempt < tries; attempt++) {
    const before = yield* findById(id);
    if (!before)
      return yield* new Refusal({ code: "not_found", message: `There is no account ${id}.` });
    const { name, fields } = yield* change(before);
    const saved = yield* batch([
      guard(
        changed,
        sql`SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE id = ${id}
          AND name IS ${before.name} AND fields = ${yield* encode(before.fields)})`,
      ),
      sql`UPDATE accounts SET name = ${name}, fields = ${yield* encode(fields)} WHERE id = ${id}`,
      ...(yield* useFiles(id, fields)),
    ]).pipe(
      Effect.as(true),
      Effect.catchTag("RuleBroken", (broken) =>
        broken.rule === changed ? Effect.succeed(false) : Effect.die(broken),
      ),
    );
    if (saved) return { ...before, name, fields };
  }
  return yield* Effect.die(new Error("Too many changes to one account at the same time."));
});

const readAdd = Schema.decodeUnknownOption(Schema.Struct({ add: Schema.Finite }));

/** Replaces `{ add: n }` with the sum, without the errors that decimals bring. */
const addTo = (field: AccountField | undefined, before: Json | undefined, value: Json): Json => {
  const add = Option.getOrUndefined(readAdd(value))?.add;
  if (field?.kind !== "number" || add === undefined) return value;
  return Number((Number(valueOf(field, before) ?? 0) + add).toFixed(field.decimals ?? 0));
};

/** What `site.accounts.update` does. It can also set what visitors can't, such as a role. */
export const updateAccount = Effect.fnUntraced(function* (
  id: string,
  { name, ...values }: { readonly [name: string]: Json },
) {
  yield* refuseUnknown(Object.keys(values));
  const { release, files } = yield* Call;
  const fields = accountFields(release.definition);
  const newName = yield* readName(name);
  const after = yield* saveAccount(
    id,
    Effect.fnUntraced(function* (before) {
      const wanted = Object.fromEntries(
        Object.entries(values).map(([field, value]) => [
          field,
          addTo(fields[field], before.fields[field], value),
        ]),
      );
      const { stored, faults } = yield* readValues(fields, wanted, files);
      if (faults.size) return yield* refusalFor(faults);
      return {
        name: newName === undefined ? before.name : newName,
        fields: { ...before.fields, ...stored },
      };
    }),
  );
  return yield* describeRow(after);
});
