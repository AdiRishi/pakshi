import type { SiteDefinition } from "@repo/definition";
import { FieldsSchema } from "@repo/definition/schema";
import { adviceForMissing, isNothingInSql, keyOf, needsValue } from "@repo/fields";
import { Database, Refusal, releasesThatWereLive, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { aboutFields, checkFields, personFields } from "./kinds.ts";

const readCount = rowsOf(Schema.Struct({ accounts: Schema.Int }));
const encodeFields = Schema.encodeEffect(Schema.fromJsonString(FieldsSchema));

/**
 * Refuses a release that promises a value which some accounts don't have. If visitors saw a release
 * with the same fields, it goes through, because going back to it is how somebody repairs a site.
 */
export const prepareAccounts = Effect.fn("accounts.prepare")(
  function* (site: SiteDefinition) {
    yield* checkFields(site);
    const needed = Object.entries(personFields(site)).filter(([, field]) => needsValue(field));
    if (!site.accounts || !needed.length) return;
    const { sql } = yield* Database;
    const fields = yield* Effect.orDie(encodeFields(site.accounts.fields));
    const required = JSON.stringify(site.accounts.required ?? []);
    const [known] = yield* sql`SELECT 1 FROM ${sql.literal(releasesThatWereLive)}
      WHERE definition -> '$.accounts.fields' = json(${fields})
        AND coalesce(definition -> '$.accounts.required', '[]') = json(${required}) LIMIT 1`;
    if (known) return;
    const problems = yield* Effect.forEach(needed, ([name, field]) => {
      const path = `$."${keyOf(name, field)}"`;
      const isColumn = Object.hasOwn(aboutFields(site), name);
      const stored = isColumn ? name : "(fields ->> ?)";
      const count = sql.unsafe<object>(
        `SELECT count(*) AS accounts FROM accounts
          WHERE may_sign_in = 1 AND ${isNothingInSql(field, stored)}`,
        isColumn ? [] : [path],
      );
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
