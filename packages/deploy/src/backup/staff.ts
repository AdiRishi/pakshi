import { nameInSql, referenceKey } from "@repo/definition";
import type { Migrations } from "@repo/definition/deployment-api";
import {
  quoted,
  readStaffGrantsSql,
  readStaffScopesSql,
  staffRevision,
} from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { RestoreRefused } from "./errors.ts";
import { type AskDatabase, readAs } from "./progress.ts";

const readEntries = readAs(Schema.Tuple([Schema.String]));
const readScope = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      collection: Schema.NonEmptyString,
      key: Schema.NonEmptyString,
      directory: Schema.NonEmptyString,
      name: Schema.NonEmptyString,
      records: Schema.NonEmptyString,
      targets: Schema.NonEmptyString,
    }),
  ),
);

const invalidScopes = () =>
  new RestoreRefused({
    reason:
      "Pakshi couldn't verify the staff restrictions and assignments. Check staff access and choose a backup or time with valid assignments.",
  });

/** Equal revisions alone cannot make an already missing or held assignment valid. */
export const readStaffRevision = Effect.fnUntraced(function* <E, R>(
  { staff }: typeof Migrations.Type,
  ask: AskDatabase<E, R>,
) {
  if (staff === undefined) return null;
  const [roster, scopes] = yield* ask([
    { sql: readStaffGrantsSql },
    { sql: readStaffScopesSql(staff >= 2) },
  ]);
  const entries = (yield* readEntries(scopes)).flat();
  const directories = new Set<string>();
  for (const entry of entries) {
    const { name, key, directory } = yield* readScope(entry).pipe(Effect.mapError(invalidScopes));
    if (key !== referenceKey(name, directory)) return yield* invalidScopes();
    directories.add(directory);
  }
  const checks = [...directories].map((directory) => ({
    sql: `SELECT a.target AS entry FROM staff_assignments a WHERE a.directory = ? AND a.target IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM ${quoted("records_" + nameInSql(directory))}
        WHERE id = a.target AND deleted_at IS NULL AND held_until IS NULL) LIMIT 1`,
    params: [directory],
  }));
  if (checks.length && (yield* ask(checks)).some((missing) => missing.length))
    return yield* invalidScopes();
  const grants = (yield* readEntries(roster)).flat();
  return yield* Effect.promise(() => staffRevision([...grants, ...entries]));
});
