import type { SiteDefinition } from "@repo/definition";
import { ScopeBinding, scopeBindings } from "@repo/fields";
import { Database, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

const readScopes = rowsOf(ScopeBinding);
const readCount = rowsOf(Schema.Struct({ total: Schema.Int }));

/** The stored restrictions outlive the releases that first put them in force. */
export const checkActiveScopes = Effect.fnUntraced(
  function* (live: SiteDefinition | undefined) {
    const { sql } = yield* Database;
    const expected = live && scopeBindings(live);
    if (!expected?.size) {
      // SQLite counts an empty table without reading a row on every staff request.
      const [count] = yield* readCount(sql`SELECT count(*) AS total FROM staff_active_scopes`);
      if (count?.total === 0) return;
    }
    const active = yield* readScopes(
      sql`SELECT collection, key, directory FROM staff_active_scopes`,
    );
    if (
      active.length !== (expected?.size ?? 0) ||
      active.some((binding) => !Equal.equals(binding, expected?.get(binding.collection)))
    )
      return yield* new Refusal({
        code: "condition",
        message:
          "The live release does not match the stored staff restrictions. Restore the matching release before continuing.",
      });
  },
  Effect.catchTag("SqlError", Effect.die),
);
