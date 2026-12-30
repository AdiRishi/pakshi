import type { DurableObjectStorage } from "@cloudflare/workers-types";
import * as Schema from "effect/Schema";

export const staffScopeNeeded =
  "This site needs a Runtime that enforces staffScope. Deploy a compatible Runtime.";

// A shell must see the restriction even when it cannot decode the rest of the definition.
const readScope = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      collections: Schema.Record(
        Schema.String,
        Schema.Struct({ staffScope: Schema.optionalKey(Schema.String) }),
      ),
    }),
  ),
);

export const hasStaffScope = ({ collections }: ReturnType<typeof readScope>) =>
  Object.values(collections).some((one) => one.staffScope !== undefined);

export function staffScopeRequired({ sql }: DurableObjectStorage) {
  let hasReleases = false;
  let checked: { definition: string; required: boolean } | undefined;
  return () => {
    if (!hasReleases) {
      hasReleases =
        sql.exec("SELECT 1 FROM sqlite_schema WHERE name = 'pakshi_releases' LIMIT 1").toArray()
          .length > 0;
      if (!hasReleases) return false;
    }
    const [live] = sql
      .exec<{ definition: string }>(
        `SELECT definition FROM pakshi_releases
       WHERE live_at IS NOT NULL ORDER BY live_at DESC, number DESC LIMIT 1`,
      )
      .toArray();
    if (!live) return false;
    if (checked?.definition === live.definition) return checked.required;
    const required = hasStaffScope(readScope(live.definition));
    checked = { definition: live.definition, required };
    return required;
  };
}
