import type { Json } from "@repo/definition/wire";
import {
  checkLocked,
  readGiven,
  refuseProblems,
  storedOr,
  type Stored,
  type Values,
} from "@repo/fields";
import { Call, Database, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { accountFields, type AccountFields } from "../fields/kinds.ts";
import { StoredFields } from "../fields/values.ts";
import { nameField, splitName, useFiles } from "./create.ts";
import { describeRow, findById, noAccount, versionOf, type AccountRow } from "./rows.ts";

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
    if (!before) return yield* noAccount(id);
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

const readAddition = Schema.decodeUnknownOption(Schema.Struct({ add: Schema.Finite }));

/** Splits `{ add: n }` for a number from the values that replace the old ones. */
function splitChanges(fields: AccountFields, changes: Values) {
  const added = new Map<string, number>();
  const given: Record<string, Json> = {};
  for (const [name, value] of Object.entries(changes)) {
    const addition = Option.getOrUndefined(readAddition(value));
    if (addition && fields[name]?.kind === "number") added.set(name, addition.add);
    else given[name] = value;
  }
  return { added, given };
}

/** The sums, without the errors that decimals bring. */
const addTo = (fields: AccountFields, before: Stored, added: ReadonlyMap<string, number>) =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]): [string, Json][] => {
      const add = added.get(name);
      if (field.kind !== "number" || add === undefined) return [];
      const sum = Number(storedOr(name, field, before) ?? 0) + add;
      return [[name, Number(sum.toFixed(field.decimals ?? 0))]];
    }),
  );

/**
 * What the site's code and staff do. It can also set what the person can't, such as a role. With a
 * `version`, it is refused if the account isn't as it was then.
 */
export const updateAccount = Effect.fnUntraced(function* (
  id: string,
  changes: Values,
  version?: string,
) {
  const fields = { name: nameField, ...accountFields((yield* Call).release.definition) };
  const { added, given } = splitChanges(fields, changes);
  // Once, because this saves the files.
  const { stored, problems } = yield* readGiven(fields, given);
  yield* refuseProblems("accounts", problems);
  const after = yield* saveAccount(
    id,
    Effect.fnUntraced(function* (before) {
      if (version !== undefined && version !== (yield* versionOf(before)))
        return yield* staffRefusal("condition", {
          en: "This account has changed in the meantime. Open it again to see how.",
          fr: "Ce compte a changé entre-temps. Ouvrez-le à nouveau pour voir.",
        });
      const sums = yield* readGiven(fields, addTo(fields, before.fields, added));
      yield* refuseProblems("accounts", sums.problems);
      const given = splitName(stored);
      const next = { ...before.fields, ...given.fields, ...sums.stored };
      yield* checkLocked(accountFields((yield* Call).release.definition), before.fields, next);
      return { name: "name" in changes ? given.name : before.name, fields: next };
    }),
  );
  return yield* describeRow(after);
});
