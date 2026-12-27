import type { SiteDefinition } from "@repo/definition";
import { FieldsSchema } from "@repo/definition/schema";
import { adviceForMissing } from "@repo/fields";
import { Database, Refusal, releasesThatWereLive, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { foldedPerson, personColumns, PersonRow } from "../people/rows.ts";
import { checkFields, isAsked } from "./kinds.ts";
import { requiredInSql } from "./required.ts";

const readPeople = rowsOf(PersonRow);
const indexPeople = Effect.gen(function* () {
  const { sql } = yield* Database;
  for (;;) {
    const rows = yield* readPeople(
      sql`SELECT ${sql.literal(personColumns)} FROM accounts WHERE folded = '{}' LIMIT 100`,
    );
    for (const row of rows)
      yield* sql`UPDATE accounts SET folded = ${foldedPerson(row)} WHERE id = ${row.id} AND folded = '{}'`;
    if (rows.length < 100) return;
  }
});

const readCount = rowsOf(Schema.Struct({ accounts: Schema.Int }));
const encodeFields = Schema.encodeEffect(Schema.fromJsonString(FieldsSchema));

/**
 * Refuses a release that promises a value which some accounts don't have. If visitors saw a release
 * with the same fields, it goes through, because going back to it is how somebody repairs a site.
 */
export const prepareAccounts = Effect.fn("accounts.prepare")(
  function* (site: SiteDefinition) {
    yield* checkFields(site);
    yield* indexPeople;
    const { sql } = yield* Database;
    const needed = requiredInSql(site, sql);
    if (!site.accounts || !needed.length) return;
    const fields = yield* Effect.orDie(encodeFields(site.accounts.fields));
    const required = JSON.stringify(site.accounts.required ?? []);
    const [known] = yield* sql`SELECT 1 FROM ${sql.literal(releasesThatWereLive)}
      WHERE definition -> '$.accounts.fields' = json(${fields})
        AND coalesce(definition -> '$.accounts.required', '[]') = json(${required}) LIMIT 1`;
    if (known) return;
    const asksAtSignIn = site.accounts.join !== "app";
    const problems = yield* Effect.forEach(needed, ({ name, field, isColumn, missing }) => {
      const canWait =
        asksAtSignIn && isAsked(field)
          ? sql`user_id IS NULL AND invited_at IS NOT NULL AND joined_at IS NULL`
          : sql`0`;
      const count = sql`SELECT count(*) AS accounts FROM accounts
        WHERE may_sign_in = 1 AND ${missing} AND NOT (${canWait})`;
      return Effect.map(readCount(count), ([{ accounts } = { accounts: 0 }]) => {
        const who = accounts === 1 ? "1 account has" : `${accounts} accounts have`;
        return accounts
          ? `accounts.${name} is required, but ${who} no value for it. ${isColumn ? `Fill it in under People in Studio first, or take "${name}" out of accounts.required.` : adviceForMissing(field)}`
          : [];
      });
    }).pipe(Effect.map((all) => all.flat()));
    if (problems.length)
      return yield* new Refusal({ code: "invalid", message: problems.join("\n") });
  },
  Effect.catchTag("SqlError", Effect.die),
);
