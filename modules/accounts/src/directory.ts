import type { Email } from "@repo/email";
import { Files } from "@repo/files";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { Accounts } from "./accounts.ts";
import { bringIn } from "./people/bring-in.ts";
import { callPeople } from "./people/called.ts";
import { canSignIn, countUninvited } from "./people/may-sign-in.ts";
import { byAddress, describeRows, findPeopleByIds, findPerson } from "./people/rows.ts";

const readIds = rowsOf(Schema.Struct({ id: Schema.String }));
const readVersions = rowsOf(Schema.Struct({ version: Schema.Int }));

export const accountsServiceLayer = Layer.effect(
  Accounts,
  Effect.gen(function* () {
    const services = yield* Effect.context<Database | Files | Email>();
    const { sql } = yield* Database;
    return Accounts.of({
      describe: Effect.fnUntraced(function* (ids, purpose) {
        if (!ids.length) return new Map();
        const rows = yield* findPeopleByIds(ids);
        return new Map((yield* describeRows(rows, purpose)).map((person) => [person.id, person]));
      }, Effect.provideContext(services)),
      titles: Effect.fnUntraced(function* (ids) {
        return ids.length ? yield* callPeople(yield* findPeopleByIds(ids)) : new Map();
      }, Effect.provideContext(services)),
      findByEmail: (email, { proven } = { proven: false }) =>
        Effect.map(
          // Whoever hasn't answered the site's questions yet is nobody so far, and goes after a day.
          readIds(sql`SELECT id FROM accounts WHERE ${byAddress(sql, email)}
            AND email_proven >= ${Number(proven)} AND unfinished_since IS NULL`),
          ([found]) => found?.id ?? null,
        ),
      canSignIn: Effect.fnUntraced(function* (id) {
        const person = yield* findPerson(id);
        return person !== null && (yield* canSignIn(person));
      }, Effect.provideContext(services)),
      bringIn: (person, known = null) =>
        bringIn(person, known).pipe(
          // It has just looked who is there, in the same transaction.
          Effect.catchTag("RuleBroken", Effect.die),
          Effect.provideContext(services),
        ),
      countUninvited: Effect.provideContext(countUninvited, services),
      exists: (id) => sql`SELECT 1 FROM accounts WHERE id = ${id}`,
      versionOf: (id) =>
        Effect.map(readVersions(sql`SELECT version FROM accounts WHERE id = ${id}`), ([found]) =>
          found ? String(found.version) : null,
        ),
    });
  }),
);
