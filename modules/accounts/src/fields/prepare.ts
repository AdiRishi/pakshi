import type { SiteDefinition } from "@repo/definition";
import { FieldsSchema } from "@repo/definition/schema";
import { adviceForMissing, isNothingInSql, keyOf, needsValue } from "@repo/fields";
import { Database, Refusal, releasesThatWereLive } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { accountFields, checkFields } from "./kinds.ts";

const encodeFields = Schema.encodeEffect(Schema.fromJsonString(FieldsSchema));

/**
 * Refuses a release that promises a value which some accounts don't have. If visitors saw a release
 * with the same fields, it goes through, because going back to it is how somebody repairs a site.
 */
export const prepareAccounts = Effect.fn("accounts.prepare")(
  function* (site: SiteDefinition) {
    yield* checkFields(site);
    const needed = Object.entries(accountFields(site)).filter(([, field]) => needsValue(field));
    if (!site.accounts || !needed.length) return;
    const { sql, batch } = yield* Database;
    const fields = yield* Effect.orDie(encodeFields(site.accounts.fields));
    const [known] = yield* sql`SELECT 1 FROM ${sql.literal(releasesThatWereLive)}
      WHERE definition -> '$.accounts.fields' = json(${fields}) LIMIT 1`;
    if (known) return;
    const counts = yield* batch(
      needed.map(([name, field]) =>
        sql.unsafe<{ accounts: number }>(
          `SELECT count(*) AS accounts FROM accounts
            WHERE may_sign_in = 1 AND ${isNothingInSql(field, "(fields ->> ?)")}`,
          [`$."${keyOf(name, field)}"`],
        ),
      ),
    );
    const problems = needed.flatMap(([name, field], index) => {
      const accounts = counts[index]?.[0]?.accounts ?? 0;
      if (!accounts) return [];
      const who = accounts === 1 ? "1 account has" : `${accounts} accounts have`;
      return [
        `accounts.${name} is required, but ${who} no value for it. ${adviceForMissing(field)}`,
      ];
    });
    if (problems.length)
      return yield* new Refusal({ code: "invalid", message: problems.join("\n") });
  },
  Effect.catchTags({ RuleBroken: Effect.die, SqlError: Effect.die }),
);
