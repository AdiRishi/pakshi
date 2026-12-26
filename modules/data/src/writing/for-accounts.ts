import { labelOf, permissionToSee } from "@repo/definition";
import { holdsMoney } from "@repo/fields";
import { Call, Database } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { orRefuse } from "../refusals.ts";
import { Collections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import type { Change } from "./changes.ts";
import { accountRules } from "./rules.ts";
import { statementsFor } from "./statements.ts";
import { toStatement } from "./steps.ts";

const isKept = ({ definition }: Collection) => definition.whenAccountDeleted === "keep";

/**
 * Deletes the records of a person. It refuses while a collection with `whenAccountDeleted: "refuse"`
 * has something of theirs, and while others still need what goes with one that has "refuseIfUsed".
 * The records of one with "keep" stay, and lose their owner.
 */
export const eraseRecords = Effect.fnUntraced(function* ({
  account,
}: {
  readonly account: string;
}) {
  const { batch } = yield* Database;
  const collections = yield* (yield* Collections).all;
  const now = yield* Clock.currentTimeMillis;
  const run = yield* toStatement;
  const target = { where: { text: "e.account_id = ?", values: [account] }, account: null };
  const owned = [...collections.values()].filter(({ definition }) => definition.owned);
  const rules = accountRules(owned, account).map(run);
  const left = owned.filter(isKept).map(({ table }) =>
    run({
      text: `UPDATE ${identifier(table)} SET account_id = NULL, version = ?, updated_at = ?
        WHERE account_id = ?`,
      values: [crypto.randomUUID(), now, account],
    }),
  );
  const changes = owned
    .filter((collection) => !isKept(collection))
    .map((collection): Change => ({
      change: "delete",
      collection,
      target,
      condition: null,
      mayBeGone: true,
      // A person can delete their account whatever points at it, unless the site says so.
      evenIfUsed: collection.definition.whenAccountDeleted !== "refuseIfUsed",
      forever: false,
    }));
  const deletions = yield* statementsFor(collections, changes, now, "account");
  yield* batch([...rules, ...left, ...deletions]).pipe(Effect.catchTag("RuleBroken", orRefuse));
});

/**
 * The collections in which something belongs to a person. A deleted record counts too, because
 * somebody can bring it back. Studio shows an amount only with "payments.read", and the site shows it
 * to the owner.
 */
export const recordsOpened = Effect.fnUntraced(function* ({
  account,
}: {
  readonly account: string;
}) {
  const { sql } = yield* Database;
  const { definition: site } = (yield* Call).release;
  const owned = [...(yield* (yield* Collections).all).values()].filter(
    ({ definition }) => definition.owned,
  );
  const found = yield* Effect.forEach(
    owned,
    Effect.fnUntraced(function* ({ name, table, definition }) {
      const [any] = yield* sql`SELECT 1 FROM ${sql(table)}
        WHERE account_id = ${account} LIMIT 1`;
      if (!any) return [];
      const label = labelOf(name, definition);
      const hasAmounts = Object.values(definition.fields).some(holdsMoney);
      return [
        { needs: permissionToSee(site, name), label },
        ...(hasAmounts ? [{ needs: "payments.read" as const, label }] : []),
      ];
    }),
  );
  return found.flat();
});
