import { accountGone, Accounts } from "@repo/accounts";
import { Database, Refusal, type RuleBroken, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { forStaff } from "./texts/staff/index.ts";

const AsText = Schema.fromJsonString(Refusal);
const write = Schema.encodeSync(AsText);
const read = Schema.decodeUnknownOption(AsText);

/**
 * A guard whose name is the refusal itself. So the batch says why it failed, also when it belongs
 * to another module that only added this module's statements to its own.
 */
export const refuseIf = Effect.map(
  Database,
  ({ sql, guard }) =>
    (
      refusal: Refusal,
      broken: string | Statement<object>,
      values: readonly (string | number | null)[] = [],
    ) =>
      guard(
        write(refusal),
        Predicate.isString(broken) ? sql.unsafe<object>(broken, values) : broken,
      ),
);

/**
 * Finds out whether somebody saves something for an account that is gone, whose data nobody would
 * delete. `kept` finds a record that named this account before, which may go on naming it: somebody
 * who changes another field sends the whole record back.
 */
export const refuseWithoutAccount = Effect.map(
  Effect.all([Database, Accounts]),
  ([{ sql }, { exists }]) =>
    (accountId: string, kept: Statement<object> = sql`SELECT 1 WHERE 0`) => ({
      refusal: accountGone(accountId),
      broken: sql`SELECT 1 WHERE NOT EXISTS (${exists(accountId)}) AND NOT EXISTS (${kept})`,
    }),
);

/** What a batch was refused for, if it was one of these guards that stopped it. */
export const refusalOf = ({ rule }: RuleBroken): Refusal | undefined =>
  Option.getOrUndefined(read(rule));

/** Only files are named by a key of another table, and staff can delete one in this moment. */
const fileGone = () => staffRefusal("not_found", forStaff.said("media.gone"));

/** Fails with the refusal of a guard. Any other rule that breaks is a mistake in this module. */
export const orRefuse = (broken: RuleBroken): Effect.Effect<never, Refusal> => {
  const refusal = refusalOf(broken);
  if (refusal) return Effect.fail(refusal);
  return broken.kind === "foreign" ? fileGone() : Effect.die(broken);
};

export const ambiguousKey = (collection: string, fields: readonly string[]) =>
  new Refusal({
    code: "duplicate",
    message: `More than one record in ${collection} matches this key.`,
    fix: "Find the matching records with list and use their IDs to give each a distinct key.",
    collection,
    fields,
  });

/** Why `retain` leaves a record that is old enough. Staff read this one. */
export const isPaidFor = new Refusal({
  code: "in_use",
  message: "Somebody still pays for this record.",
  says: forStaff.said("paidFor"),
});
/** Its time counts from when that ended, so nothing is wrong and nobody has to know. */
export const wasPaidFor = new Refusal({
  code: "condition",
  message: "Somebody paid for this record until a moment ago.",
});
