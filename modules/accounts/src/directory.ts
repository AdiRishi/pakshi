import { Files } from "@repo/files";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { Accounts } from "./accounts.ts";
import { callPeople } from "./people/called.ts";
import { describeRows, findPeopleByIds } from "./people/rows.ts";

const readIds = rowsOf(Schema.Struct({ id: Schema.String }));

export const accountsServiceLayer = Layer.effect(
  Accounts,
  Effect.gen(function* () {
    const services = yield* Effect.context<Database | Files>();
    const { sql } = yield* Database;
    return Accounts.of({
      describe: Effect.fnUntraced(function* (ids) {
        if (!ids.length) return new Map();
        const rows = yield* findPeopleByIds(ids);
        return new Map((yield* describeRows(rows)).map((person) => [person.id, person]));
      }, Effect.provideContext(services)),
      titles: Effect.fnUntraced(function* (ids) {
        return ids.length ? yield* callPeople(yield* findPeopleByIds(ids)) : new Map();
      }, Effect.provideContext(services)),
      findByEmail: (email) =>
        Effect.map(
          readIds(sql`SELECT id FROM accounts WHERE email = ${email.toLowerCase()}`),
          ([found]) => found?.id ?? null,
        ),
      exists: (id) => sql`SELECT 1 FROM accounts WHERE id = ${id}`,
    });
  }),
);
