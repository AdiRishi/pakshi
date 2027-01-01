import { nameInSql, type SiteDefinition } from "@repo/definition";
import { scopeBindings, scopeChanges, type ScopeBinding } from "@repo/fields";
import { Database, Refusal, rowsOf, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { newToken, storedValue, tableOf, type Collection } from "./layout.ts";
import { hasLiveTargets, liveTarget } from "./pointable.ts";
import { identifier, literal } from "./text.ts";

const readOld = rowsOf(Schema.Struct({ collection: Schema.String, key: Schema.String }));
const readEvidence = rowsOf(Schema.Struct({ records: Schema.String, directory: Schema.String }));

const recordsOf = (collection: string) => tableOf(collection, { made: "records" });

export function membershipWatches(collections: Iterable<Collection>) {
  const watches = new Map<string, { collection: string; field?: Collection["staffScope"] }>();
  for (const { name, staffScope } of collections) {
    if (!staffScope) continue;
    const { key, directory } = staffScope;
    watches.set(`${name} ${key}`, { collection: name, field: staffScope });
    watches.set(`${directory} id`, { collection: directory });
  }
  return watches;
}

const events = ["INSERT", "DELETE", "UPDATE"] as const;
const trigger = (collection: string, key: string, event: string) =>
  `pakshi_scope_${event} ${recordsOf(collection)} ${nameInSql(key)}`;

// Restore tracks every membership change. Finishing a hold at the same live target
// or dropping it before it became visible leaves the approved scope intact.
function membershipChanges(field: Collection["staffScope"]) {
  if (!field)
    return {
      changed: "OLD.id IS NOT NEW.id",
      review: { INSERT: newToken, DELETE: newToken, UPDATE: newToken },
    };
  const keepIf = (condition: string) =>
    `CASE WHEN ${condition} THEN review_revision ELSE ${newToken} END`;
  const target = storedValue(field, "NEW");
  const valid = liveTarget(recordsOf(field.directory), target);
  const held = "OLD.held_until IS NOT NULL";
  const moved = `OLD.id IS NOT NEW.id OR ${storedValue(field, "OLD")} IS NOT ${target}`;
  return {
    changed: `(${held}) <> (NEW.held_until IS NOT NULL) OR ${moved}`,
    review: {
      INSERT: keepIf(valid),
      DELETE: keepIf(held),
      UPDATE: keepIf(`${held} AND NOT (${moved}) AND (NEW.deleted_at IS NOT NULL OR ${valid})`),
    },
  };
}

/** Held source records already count towards a review. A held directory target isn't live. */
export const watchMembership = Effect.fnUntraced(function* (
  collections: Iterable<Collection>,
  now: number,
) {
  const { sql } = yield* Database;
  for (const { collection, field } of membershipWatches(collections).values()) {
    const key = field?.key ?? "id";
    yield* sql`INSERT INTO pakshi_scope_membership (collection, key, revision, review_revision, wanted_at)
      VALUES (${collection}, ${key}, ${sql.literal(newToken)}, ${sql.literal(newToken)}, ${now})
      ON CONFLICT (collection, key) DO UPDATE SET wanted_at = excluded.wanted_at`;
    const included = (row: string) =>
      field
        ? `${row}.deleted_at IS NULL`
        : `${row}.deleted_at IS NULL AND ${row}.held_until IS NULL`;
    const column = field ? `, ${identifier(field.place === "column" ? key : "more")}` : "";
    const { changed, review } = membershipChanges(field);
    for (const event of events) {
      const when =
        event === "UPDATE"
          ? `(${included("OLD")}) <> (${included("NEW")})
          OR ((${included("NEW")}) AND (${changed}))`
          : included(event === "DELETE" ? "OLD" : "NEW");
      const on = event === "UPDATE" ? `UPDATE OF id, deleted_at, held_until${column}` : event;
      yield* sql.unsafe(`CREATE TRIGGER IF NOT EXISTS ${identifier(trigger(collection, key, event))}
        AFTER ${on} ON ${identifier(recordsOf(collection))} WHEN ${when}
        BEGIN
          UPDATE pakshi_scope_membership SET revision = ${newToken}, review_revision = ${review[event]}
            WHERE collection = ${literal(collection)} AND key = ${literal(key)};
        END`);
    }
  }
});

export const retireMembership = Effect.fnUntraced(function* (
  wanted: ReadonlySet<string>,
  before: number,
) {
  const { sql } = yield* Database;
  const old = yield* readOld(
    sql`SELECT collection, key FROM pakshi_scope_membership WHERE wanted_at < ${before}`,
  );
  for (const { collection, key } of old) {
    if (wanted.has(`${collection} ${key}`)) continue;
    for (const event of events)
      yield* sql`DROP TRIGGER IF EXISTS ${sql(trigger(collection, key, event))}`;
    yield* sql`DELETE FROM pakshi_scope_membership WHERE collection = ${collection} AND key = ${key}`;
  }
});

function reviewedBindings(
  live: SiteDefinition | undefined,
  next: SiteDefinition,
  affected: readonly string[],
) {
  const retained = new Set(affected);
  const bindings: ScopeBinding[] = [];
  for (const change of scopeChanges(live, next)) {
    if (change.kind !== "added") bindings.push(change.before);
    if (change.kind !== "removed") {
      bindings.push(change.after);
      retained.delete(change.after.collection);
    }
  }
  const current = scopeBindings(next);
  for (const collection of retained) {
    const binding = current.get(collection);
    if (binding) bindings.push(binding);
  }
  return bindings.sort((a, b) => a.collection.localeCompare(b.collection));
}

/** Both sides of binding changes, plus retained collections whose staff rights change. */
export const scopeMembership = Effect.fn("data.scopeMembership")(
  function* (
    live: SiteDefinition | undefined,
    next: SiteDefinition,
    affected: readonly string[] = [],
    targets: readonly { readonly directory: string; readonly target: string | null }[] = [],
  ) {
    const { sql } = yield* Database;
    const evidence = [];
    const directories = new Set<string>();
    for (const binding of reviewedBindings(live, next, affected)) {
      const { collection, key, directory } = binding;
      const [membership] =
        yield* readEvidence(sql`SELECT r.review_revision AS records, d.revision AS directory
        FROM pakshi_scope_membership r, pakshi_scope_membership d
        WHERE r.collection = ${collection} AND r.key = ${key}
          AND d.collection = ${directory} AND d.key = 'id'`);
      if (!membership)
        return yield* new Refusal({
          code: "invalid",
          message: "Prepare this release again before reviewing record access.",
        });
      evidence.push({ binding, ...membership });
      directories.add(directory);
    }
    for (const [directory, grants] of Map.groupBy(targets, (grant) => grant.directory)) {
      if (!directories.has(directory)) continue;
      const ids = grants.flatMap(({ target }) => (target === null ? [] : [target]));
      if (ids.length && !(yield* hasLiveTargets(recordsOf(directory), ids)))
        return yield* new Refusal({
          code: "invalid",
          message: `An assigned record in ${directory} is no longer available. Review staff assignments.`,
        });
    }
    return evidence;
  },
  transaction,
  Effect.catchTag("SqlError", Effect.die),
);
