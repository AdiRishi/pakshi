import { accounts } from "@repo/accounts/contract";
import { simulatedEmailMigrations } from "@repo/email/runtime";
import { answerTo, Database, type Module, readCopyRows } from "@repo/module/runtime";
import { pretendMigrations } from "@repo/payments/pretend";
import * as Effect from "effect/Effect";

import { simulationMigrations } from "./clock.ts";

/** A developer's computer keeps the mailbox and the payment provider in the site's database. */
export const simulation: Module<Database> = {
  id: "simulation",
  migrations: [...simulationMigrations, ...simulatedEmailMigrations, ...pretendMigrations],
  answers: [
    answerTo(
      accounts,
      "copied",
      Effect.fnUntraced(function* ({ addresses }) {
        const { sql } = yield* Database;
        const sent =
          yield* readCopyRows(sql`SELECT email ->> 'to' AS recipient, email ->> 'purpose' AS purpose
        FROM email_simulated WHERE lower(email ->> 'to') IN (SELECT value FROM json_each(${JSON.stringify(addresses)}))`);
        return { data: { simulatedEmails: sent } };
      }),
    ),
    answerTo(
      accounts,
      "erased",
      Effect.fnUntraced(function* ({ addresses }) {
        const { sql } = yield* Database;
        const theirs = sql`SELECT value FROM json_each(${JSON.stringify(addresses)})`;
        yield* sql`DELETE FROM email_simulated WHERE lower(email ->> 'to') IN (${theirs})
        OR lower(email ->> 'replyTo') IN (${theirs})`;
        yield* sql`UPDATE pretend_bank SET value = json_set(value, '$.email', NULL)
        WHERE kind = 'checkout' AND lower(value ->> 'email') IN (${theirs})`;
      }),
    ),
  ],
};
