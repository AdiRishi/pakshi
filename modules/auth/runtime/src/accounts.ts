import type { Database } from "@pakshi/runtime";
import { eq } from "drizzle-orm";
import * as Effect from "effect/Effect";

import { users } from "./tables.js";

/** False only once the account is gone. A failed read fails the caller. */
export function accountExists({ db, run }: Database["Service"]) {
  return (id: string) =>
    run(db.select({ id: users.id }).from(users).where(eq(users.id, id))).pipe(
      Effect.map((found) => found.length > 0),
      Effect.orDie,
    );
}
