import { StaffAddresses } from "@repo/email";
import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { permissionsOfRole, readRoles } from "./roles.ts";

const Reader = Schema.Struct({
  email: Schema.String,
  language: Schema.NullOr(Schema.Literals(["en", "fr"])),
});

export const staffAddressesServiceLayer = Layer.effect(
  StaffAddresses,
  Effect.gen(function* () {
    const database = yield* Database;
    const { sql } = database;
    const readWithRoles = SqlSchema.findAll({
      Request: Schema.Array(Schema.String),
      Result: Reader,
      execute: (roles) => sql`SELECT email, language FROM staff_users WHERE getsEmails = 1
        AND role IN (SELECT value FROM json_each(${JSON.stringify(roles)})) ORDER BY email`,
    });
    const readAll = SqlSchema.findAll({
      Request: Schema.Void,
      Result: Reader,
      execute: () =>
        sql`SELECT email, language FROM staff_users WHERE getsEmails = 1 ORDER BY email`,
    });
    const readOne = SqlSchema.findAll({
      Request: Schema.String,
      Result: Reader,
      execute: (email) => sql`SELECT email, language FROM staff_users WHERE email = ${email}`,
    });
    return StaffAddresses.of({
      list: Effect.fnUntraced(
        function* (permission) {
          if (permission === undefined) return yield* readAll();
          const roles = yield* readRoles;
          const theirs = yield* Effect.filter([...roles.keys()], (id) =>
            Effect.map(permissionsOfRole(roles, id), (can) => can.includes(permission)),
          );
          return yield* readWithRoles(theirs);
        },
        Effect.provideService(Database, database),
      ),
      find: Effect.fnUntraced(function* (email) {
        const [found] = yield* readOne(email.trim().toLowerCase());
        return found ?? { email, language: null };
      }),
    });
  }),
);
