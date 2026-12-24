import { fields, group, page, pageByOffset, type Database } from "@pakshi/runtime";
import { desc, getTableColumns, gte, lt, sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { emailFailures } from "./tables.js";

const week = 7 * 24 * 60 * 60 * 1000;
const iso = (at: number) => new Date(at).toISOString();

/**
 * Counts the sign-in codes that did not go out, for staff. A row holds the reason and no
 * address, because a list of addresses would show staff who has an account.
 */
export function openEmailFailures({ db, run, batch }: Database["Service"]) {
  const record = Effect.fnUntraced(
    function* (reason: string) {
      const now = yield* Clock.currentTimeMillis;
      const lastAt = iso(now);
      yield* batch([
        db.delete(emailFailures).where(lt(emailFailures.lastAt, iso(now - week))),
        db
          .insert(emailFailures)
          .values({ reason, count: 1, lastAt })
          .onConflictDoUpdate({
            target: emailFailures.reason,
            set: { count: sql`${emailFailures.count} + 1`, lastAt },
          }),
      ]);
    },
    Effect.catch(({ message }) =>
      Effect.sync(() => console.error(`A failed sign-in email was not counted. ${message}`)),
    ),
  );

  /** The last week's failures, newest first. */
  const studio = group(
    "activity",
    { label: { en: "Activity", fr: "Activité" }, icon: "calendar" },
    [
      page("failed-emails", {
        label: { en: "Failed sign-in emails", fr: "E-mails de connexion en échec" },
        permission: "read",
        empty: {
          en: "No sign-in email failed in the last seven days",
          fr: "Aucun e-mail de connexion en échec depuis sept jours",
        },
        fields: {
          reason: fields.text({ label: { en: "Reason", fr: "Raison" } }),
          count: fields.integer({ label: { en: "Failed", fr: "Échecs" } }),
          lastAt: fields.datetime({ label: { en: "Last failed", fr: "Dernier échec" } }),
        },
        list: pageByOffset(
          Effect.fnUntraced(function* ({ limit, offset }) {
            const now = yield* Clock.currentTimeMillis;
            return yield* run(
              db
                .select({ id: emailFailures.reason, ...getTableColumns(emailFailures) })
                .from(emailFailures)
                .where(gte(emailFailures.lastAt, iso(now - week)))
                .orderBy(desc(emailFailures.lastAt), emailFailures.reason)
                .limit(limit)
                .offset(offset),
            );
          }),
        ),
      }),
    ],
  );

  return { record, studio };
}
