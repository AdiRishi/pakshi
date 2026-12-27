import { EmailRecipientSchema } from "@repo/definition/schema";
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
export const nameOf = ({
  name,
  email,
  phone,
  userId,
}: Known & { readonly userId?: string | null }) => name ?? email ?? phone ?? userId ?? "";

/** A person for the activity log, also of other modules that change something about them. */
export const personThing = ({
  id,
  name,
  phone,
  email,
  user_id,
}: Known & Pick<PersonRow, "id"> & { readonly user_id?: string | null }) =>
  ({
    kind: "person",
    id,
    accountId: id,
    name: nameOf({ name, phone, email, userId: user_id ?? null }),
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
      "pakshi.isBlocked": {
        label: forStaff.said("log.isBlocked"),
        value: row.blocked_at !== null,
      },
      ...loggedFields(accountFields(definition), row.fields, {
        timeZone: definition.timeZone,
        // This module knows no titles of what a field points at.
        nameOf: (id) => id,
      }),
    },
  } satisfies Thing;
});

export const accountThing: ReadThing<
  Effect.Services<ReturnType<typeof findPerson>>,
  Thing | null
> = Effect.fnUntraced(function* (input, done) {
  // Somebody new may have no address, and gets an ID only with the answer.
  const asked = Option.getOrUndefined(Option.orElse(readDone(done), () => readInput(input)));
  if (!asked) return null;
  const row = yield* "id" in asked ? findPerson(asked.id) : findPersonByEmail(asked.person.email);
  if (!row) return null;
  return yield* thingOf(row);
});

const readEmail = Schema.decodeUnknownOption(
  Schema.Union([
    Schema.Struct({ to: EmailRecipientSchema, subject: Schema.String, secret: Schema.Boolean }),
    Schema.Struct({ to: EmailRecipientSchema, message: Schema.String }),
  ]),
);

/**
 * An email that the code of a button sends. If the address belongs to an account, it is about that
 * person, so whoever looks at them finds it. `done` tells before from after.
 */
export const emailThing: ReadThing<Effect.Services<ReturnType<typeof findPersonByEmail>>> =
  Effect.fnUntraced(function* (input, done) {
    const email = Option.getOrUndefined(readEmail(input));
    if (!email) return null;
    const { to } = email;
    const name =
      "message" in email
        ? email.message
        : email.secret
          ? forStaff.said("log.secretEmail")
          : email.subject;
    const from = (yield* Call).pressedBy?.record;
    const person = typeof to === "string" ? yield* findPersonByEmail(to) : undefined;
    return {
      ...(person
        ? { kind: "person", id: person.id, accountId: person.id }
        : { kind: "sent_email", id: null }),
      ...(typeof to === "string" && { address: to }),
      ...(from && { from }),
      // Whom it went to needs more.
      needs: typeof to === "string" ? "any staff" : to.staff,
      name,
      fields:
        done === undefined
          ? {}
          : {
              to: {
                label: forStaff.said("log.to"),
                value:
                  typeof to === "string"
                    ? to
                    : { $says: forStaff.said("log.toStaff", { permission: to.staff }) },
                needs: "people.read",
              },
            },
    };
  });
