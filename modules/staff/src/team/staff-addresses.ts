import type { Area } from "@repo/definition";
import { StaffAddresses, type StaffReader } from "@repo/email";
import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { areasOf, roles } from "../contract/roles.ts";

const rolesWith = (area: Area | undefined) =>
  roles.filter((role) => area === undefined || areasOf[role].includes(area));

export const staffAddressesServiceLayer = Layer.effect(
  StaffAddresses,
  Effect.gen(function* () {
    const { sql } = yield* Database;
    return StaffAddresses.of({
      list: (area) =>
        sql<StaffReader>`SELECT email, language FROM staff_users WHERE getsEmails = 1
          AND role IN (SELECT value FROM json_each(${JSON.stringify(rolesWith(area))}))
          ORDER BY email`,
      find: Effect.fnUntraced(function* (email) {
        const [found] = yield* sql<StaffReader>`SELECT email, language FROM staff_users
          WHERE email = ${email.trim().toLowerCase()}`;
        return found ?? { email, language: null };
      }),
    });
  }),
);
