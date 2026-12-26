import { loggedFields } from "@repo/fields";
import { Call, type ReadThing, type Thing } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { accountFields } from "../fields/kinds.ts";
import { forStaff } from "../texts/staff/index.ts";
import { type AccountRow, findByEmail, findById } from "./rows.ts";

/** A person for the activity log, also of other modules that change something about them. */
export const personThing = ({ id, name, email }: Pick<AccountRow, "id" | "name" | "email">) =>
  ({
    kind: "person",
    id,
    accountId: id,
    name: name ?? email,
    needs: "people.read",
    isPersonal: true,
  }) satisfies Omit<Thing, "fields">;

const readInput = Schema.decodeUnknownOption(
  Schema.Union([
    Schema.Struct({ id: Schema.String }),
    Schema.Struct({ person: Schema.Struct({ email: Schema.String }) }),
  ]),
);

export const accountThing: ReadThing<Effect.Services<ReturnType<typeof findById>>> =
  Effect.fnUntraced(function* (input) {
    const asked = Option.getOrUndefined(readInput(input));
    if (!asked) return null;
    const row = yield* "id" in asked ? findById(asked.id) : findByEmail(asked.person.email);
    if (!row) return null;
    const { definition } = (yield* Call).release;
    return {
      ...personThing(row),
      fields: {
        "pakshi.name": { label: forStaff.said("log.name"), value: row.name },
        ...loggedFields(accountFields(definition), row.fields, {
          timeZone: definition.timeZone,
          // This module knows no titles of what a field points at.
          nameOf: (id) => id,
        }),
      },
    };
  });

const readEmail = Schema.decodeUnknownOption(
  Schema.Struct({ to: Schema.String, subject: Schema.String, secret: Schema.Boolean }),
);

/**
 * An email that the code of a button sends. If the address belongs to an account, it is about that
 * person, so whoever looks at them finds it. `done` tells before from after.
 */
export const emailThing: ReadThing<Effect.Services<ReturnType<typeof findByEmail>>> =
  Effect.fnUntraced(function* (input, done) {
    const email = Option.getOrUndefined(readEmail(input));
    if (!email) return null;
    const { to, subject, secret } = email;
    const person = to === "staff" ? undefined : yield* findByEmail(to);
    return {
      ...(person
        ? { kind: "person", id: person.id, accountId: person.id }
        : { kind: "sent_email", id: null }),
      ...(to !== "staff" && { address: to }),
      name: secret ? forStaff.said("log.secretEmail") : subject,
      fields:
        done === undefined
          ? {}
          : {
              to: {
                label: forStaff.said("log.to"),
                value: to === "staff" ? { $says: forStaff.said("log.toStaff") } : to,
                needs: "people.read",
              },
            },
    };
  });
