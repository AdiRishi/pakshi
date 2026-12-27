import { createHash } from "node:crypto";

import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

const versions = new WeakMap<Schema.Constraint, string>();
const fieldNames = Schema.is(Schema.Array(Schema.String));

// Field order and documentation can change without changing what a waiting job means.
function contract(key: string, value: Schema.Json) {
  if ((key === "description" || key === "title") && typeof value === "string") return undefined;
  if (key === "required" && fieldNames(value)) return value.toSorted();
  if (!Predicate.isObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((name) => [name, value[name]]),
  );
}

export function payloadVersion(schema: Schema.Constraint) {
  const known = versions.get(schema);
  if (known) return known;
  const document = Schema.toJsonSchemaDocument(schema, { onExcessProperty: "error" });
  const version = createHash("sha256").update(JSON.stringify(document, contract)).digest("hex");
  versions.set(schema, version);
  return version;
}
