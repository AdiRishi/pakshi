import { fields, InvalidInput, type Json, type Users } from "@pakshi/runtime";
import type { SQL } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Customers } from "./index.js";

const isPart = Schema.is(Schema.Struct({ contains: Schema.String }));

type TitlesQuery = { readonly ids?: readonly string[]; readonly search?: string };

/** What staff fill in when they give something to a person. `openPeople` finds the person. */
export const giving = {
  person: fields.reference("people", {
    label: { en: "Person", fr: "Personne" },
    description: {
      en: "Someone who has signed in to the site before.",
      fr: "Une personne qui s'est déjà connectée au site.",
    },
    required: true,
  }),
  note: fields.text({
    label: "Note",
    description: { en: "Only staff see it.", fr: "Visible par l'équipe uniquement." },
    multiline: true,
    maxLength: 1000,
  }),
};

/**
 * Names the people behind customers on a staff page. They are email addresses, so the page's
 * permission has to say so.
 */
export function openPeople(users: Users["Service"], customers: Customers["Service"]) {
  return {
    /** Selects the IDs of the customers that a list's filter on their address finds. */
    matching: (condition: Json): Effect.Effect<SQL, InvalidInput> =>
      isPart(condition)
        ? Effect.succeed(customers.behind(users.addressed(condition.contains)))
        : Effect.fail(new InvalidInput({ message: "Search for part of an address." })),
    /** An address for each customer who still has an account. */
    addresses: Effect.fnUntraced(function* (ids: readonly string[]) {
      const known = yield* customers.find({ ids: [...new Set(ids)] });
      const accounts = yield* users.find({ ids: known.flatMap(({ userId }) => userId ?? []) });
      const emails = new Map(accounts.map(({ id, email }) => [id, email]));
      return new Map(
        known.flatMap(({ id, userId }) => {
          const email = userId === null ? undefined : emails.get(userId);
          return email === undefined ? [] : [[id, email] as const];
        }),
      );
    }),
    /** The address of each of these accounts that still exists. */
    accounts: (userIds: readonly string[]) =>
      Effect.map(
        users.find({ ids: userIds }),
        (found) => new Map(found.map(({ id, email }) => [id, email])),
      ),
    /** For a reference field that lets staff choose an account. */
    titles: ({ ids, search = "" }: TitlesQuery) =>
      Effect.map(users.find(ids ? { ids } : { search }), (found) =>
        found.map(({ id, email }) => ({ id, title: email })),
      ),
    /** The customer behind an account that staff chose, or null if it is gone. */
    customerOf: Effect.fnUntraced(function* (userId: string) {
      return (yield* users.exists(userId)) ? yield* customers.resolve(userId) : null;
    }),
  };
}
export type People = ReturnType<typeof openPeople>;
