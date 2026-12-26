import { loggedFields } from "@repo/fields";
import { Call, type ReadThing, type Thing } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { accountFields } from "../fields/kinds.ts";
import { forStaff } from "../texts/staff/index.ts";
import { findPerson, findPersonByEmail, type PersonRow } from "./rows.ts";

type Known = Pick<PersonRow, "name" | "email" | "phone">;

/** What staff call somebody who may never have told the site a name. */
export const nameOf = ({ name, email, phone }: Known) => name ?? email ?? phone ?? "";

/** A person for the activity log, also of other modules that change something about them. */
export const personThing = ({ id, ...person }: Known & Pick<PersonRow, "id">) =>
  ({
    kind: "person",
    id,
    accountId: id,
    name: nameOf(person),
    needs: "people.read",
    isPersonal: true,
  }) satisfies Omit<Thing, "fields">;

const WithId = Schema.Struct({ id: Schema.String });
const readInput = Schema.decodeUnknownOption(
  Schema.Union([WithId, Schema.Struct({ person: Schema.Struct({ email: Schema.String }) })]),
);
const readDone = Schema.decodeUnknownOption(WithId);

/** A person with everything that staff can read of them, to compare before and after. */
export const thingOf = Effect.fnUntraced(function* (row: PersonRow) {
  const { definition } = (yield* Call).release;
  return {
    ...personThing(row),
    fields: {
      "pakshi.name": { label: forStaff.said("log.name"), value: row.name },
      "pakshi.email": { label: forStaff.said("log.email"), value: row.email },
      "pakshi.phone": { label: forStaff.said("log.phone"), value: row.phone },
      "pakshi.language": { label: forStaff.said("log.language"), value: row.language },
      ...loggedFields(accountFields(definition), row.fields, {
        timeZone: definition.timeZone,
        // This module knows no titles of what a field points at.
        nameOf: (id) => id,
      }),
    },
  } satisfies Thing;
});

export const accountThing: ReadThing<Effect.Services<ReturnType<typeof findPerson>>> =
  Effect.fnUntraced(function* (input, done) {
    // Somebody new may have no address, and gets an ID only with the answer.
    const asked = Option.getOrUndefined(Option.orElse(readDone(done), () => readInput(input)));
    if (!asked) return null;
    const row = yield* "id" in asked ? findPerson(asked.id) : findPersonByEmail(asked.person.email);
    if (!row) return null;
    return yield* thingOf(row);
  });
