import { Accounts } from "@repo/accounts";
import { Database, Refusal, type RuleBroken } from "@repo/module/runtime";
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

/** Stops a batch that saves something for an account that is gone, whose data nobody would delete. */
export const refuseWithoutAccount = Effect.map(
  Effect.all([Database, Accounts]),
  ([{ sql, guard }, { exists }]) =>
    (accountId: string) =>
      guard(
        write(
          new Refusal({
            code: "not_found",
            message: `There is no account ${accountId}.`,
            says: forStaff.said("accountGone"),
          }),
        ),
        sql`SELECT 1 WHERE NOT EXISTS (${exists(accountId)})`,
      ),
);

/** What a batch was refused for, if it was one of these guards that stopped it. */
export const refusalOf = ({ rule }: RuleBroken): Refusal | undefined =>
  Option.getOrUndefined(read(rule));

/** Fails with the refusal of a guard. Any other rule that breaks is a mistake in this module. */
export const orRefuse = (broken: RuleBroken): Effect.Effect<never, Refusal> => {
  const refusal = refusalOf(broken);
  return refusal ? Effect.fail(refusal) : Effect.die(broken);
};
