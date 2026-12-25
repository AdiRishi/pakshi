import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

/** For what is asked before the first deployment has made the tables. */
export const hasTable = Effect.fnUntraced(function* (name: string) {
  const { sql } = yield* Database;
  const found = yield* sql`SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ${name}`;
  return found.length > 0;
});
