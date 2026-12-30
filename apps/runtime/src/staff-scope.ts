import type { DurableObjectStorage } from "@cloudflare/workers-types";
import { hasStaffScope } from "@repo/definition";
import * as Schema from "effect/Schema";

export const staffScopeNeeded =
  "This site needs a Runtime that enforces staffScope. Deploy a compatible Runtime.";

// A shell must see the restriction even when it cannot decode the rest of the definition.
const readScope = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      collections: Schema.Record(
        Schema.String,
        Schema.Struct({ staffScope: Schema.optionalKey(Schema.String) }),
      ),
    }),
  ),
);

export function requiresScope(definition: string) {
  const decoded = readScope(definition);
  return decoded._tag === "None" || hasStaffScope(decoded.value);
}

function hasActiveScopes({ sql }: Pick<DurableObjectStorage, "sql">) {
  return (
    sql.exec<{ total: number }>("SELECT count(*) AS total FROM staff_active_scopes").one().total > 0
  );
}

export function staffScopeRequired({ sql }: DurableObjectStorage) {
  let hasReleases = false;
  let hasScopes = false;
  let checked: { definition: string; required: boolean } | undefined;
  const exists = (name: string) =>
    sql.exec("SELECT 1 FROM sqlite_schema WHERE name = ? LIMIT 1", name).toArray().length > 0;
  return (release?: number) => {
    hasScopes ||= exists("staff_active_scopes");
    if (hasScopes && hasActiveScopes({ sql })) return true;
    hasReleases ||= exists("pakshi_releases");
    if (!hasReleases) return false;
    const [live] = sql
      .exec<{ definition: string }>(
        `SELECT definition FROM pakshi_releases
       WHERE live_at IS NOT NULL ORDER BY live_at DESC, number DESC LIMIT 1`,
      )
      .toArray();
    if (live && checked?.definition !== live.definition)
      checked = { definition: live.definition, required: requiresScope(live.definition) };
    if (live && checked?.required) return true;
    if (release === undefined) return false;
    const [pin] = sql
      .exec<{ definition: string }>(
        "SELECT definition FROM pakshi_releases WHERE number = ?",
        release,
      )
      .toArray();
    return pin !== undefined && requiresScope(pin.definition);
  };
}
