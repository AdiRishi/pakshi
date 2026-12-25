import { StaffAddresses } from "@repo/email";
import { Database } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/** The staff who chose to get the site's emails. */
export const staffAddresses = Layer.effect(
  StaffAddresses,
  Effect.gen(function* () {
    const { sql } = yield* Database;
    return StaffAddresses.of({
      list: sql<{ email: string }>`SELECT email FROM staff_users WHERE getsEmails = 1
        ORDER BY email`.pipe(Effect.map((rows) => rows.map(({ email }) => email))),
    });
  }),
);
