import { StaffAddresses } from "@repo/email";
import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { permissionsOfRole, readRoles } from "./roles.ts";

const Row = Schema.Struct({
  email: Schema.String,
  language: Schema.NullOr(Schema.Literals(["en", "fr"])),
  role: Schema.String,
});

export const staffAddressesServiceLayer = Layer.effect(
  StaffAddresses,
  Effect.gen(function* () {
    const database = yield* Database;
    const { sql } = database;
    const subscribers = SqlSchema.findAll({
      Request: Schema.NullOr(Schema.String),
      Result: Row,
      execute: (email) =>
        sql`SELECT email, language, role FROM staff_users WHERE getsEmails = 1
          ${email === null ? sql`` : sql`AND email = ${email}`} ORDER BY email`,
    });
    const readOne = SqlSchema.findAll({
      Request: Schema.String,
      Result: Row,
      execute: (email) => sql`SELECT email, language, role FROM staff_users WHERE email = ${email}`,
    });
    const withPermissions = Effect.fnUntraced(
      function* (rows: readonly (typeof Row.Type)[]) {
        const roles = yield* readRoles;
        return yield* Effect.forEach(rows, ({ role, ...reader }) =>
          Effect.map(permissionsOfRole(roles, role), (permissions) => ({ ...reader, permissions })),
        );
      },
      Effect.provideService(Database, database),
    );
    return StaffAddresses.of({
      list: Effect.fnUntraced(function* (permission, email) {
        const all = yield* withPermissions(yield* subscribers(email ?? null));
        return permission === undefined
          ? all
          : all.filter(({ permissions }) => permissions.includes(permission));
      }),
      find: Effect.fnUntraced(function* (email) {
        const [found] = yield* withPermissions(yield* readOne(email.trim().toLowerCase()));
        return found ?? { email, language: null, permissions: null };
      }),
    });
  }),
);
