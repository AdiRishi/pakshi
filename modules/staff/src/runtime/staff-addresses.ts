import { StaffAddresses } from "@repo/email";
import { Database } from "@repo/runtime";
import type { Area } from "@repo/runtime/contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { areasOf, roles } from "../contract/roles.ts";

const rolesWith = (area: Area | undefined) =>
  roles.filter((role) => area === undefined || areasOf[role].includes(area));

/** The staff who chose to get the site's emails. */
export const staffAddresses = Layer.effect(
  StaffAddresses,
  Effect.gen(function* () {
    const { sql } = yield* Database;
    return StaffAddresses.of({
      list: (area) =>
        sql<{ email: string }>`SELECT email FROM staff_users WHERE getsEmails = 1
          AND role IN (SELECT value FROM json_each(${JSON.stringify(rolesWith(area))}))
          ORDER BY email`.pipe(Effect.map((rows) => rows.map(({ email }) => email))),
    });
  }),
);
