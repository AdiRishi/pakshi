import type { CollectionDefinition, SiteDefinition } from "@repo/definition";
import * as Schema from "effect/Schema";

import { keyOf } from "./keys.ts";

export const storageKind = ({ made }: Pick<CollectionDefinition, "made">) =>
  made === "content" || made === "single" ? "content" : "records";

export const ScopeBinding = Schema.Struct({
  collection: Schema.NonEmptyString,
  key: Schema.NonEmptyString,
  directory: Schema.NonEmptyString,
});
export type ScopeBinding = typeof ScopeBinding.Type;

export const ScopeChange = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("added"), after: ScopeBinding }),
  Schema.Struct({ kind: Schema.Literal("changed"), before: ScopeBinding, after: ScopeBinding }),
  Schema.Struct({ kind: Schema.Literal("removed"), before: ScopeBinding, retired: Schema.Boolean }),
]);
export type ScopeChange = typeof ScopeChange.Type;

const byDefinition = new WeakMap<SiteDefinition, ReadonlyMap<string, ScopeBinding>>();

export function scopeBindings(site: SiteDefinition): ReadonlyMap<string, ScopeBinding> {
  const known = byDefinition.get(site);
  if (known) return known;
  const bindings = new Map<string, ScopeBinding>();
  for (const [collection, { staffScope, fields }] of Object.entries(site.collections)) {
    if (staffScope === undefined) continue;
    const field = fields[staffScope];
    if (field?.kind !== "reference") throw new Error(`Invalid staffScope on ${collection}.`);
    bindings.set(collection, { collection, key: keyOf(staffScope, field), directory: field.to });
  }
  byDefinition.set(site, bindings);
  return bindings;
}

export function directoriesOf(site: SiteDefinition) {
  const directories = new Map<string, string[]>();
  for (const { collection, directory } of scopeBindings(site).values()) {
    const collections = directories.get(directory) ?? [];
    collections.push(collection);
    directories.set(directory, collections);
  }
  return directories;
}

export function scopeChanges(live: SiteDefinition | undefined, next: SiteDefinition) {
  const old = live && scopeBindings(live);
  const current = scopeBindings(next);
  const changes: ScopeChange[] = [];
  for (const after of current.values()) {
    const before = old?.get(after.collection);
    if (!before) changes.push({ kind: "added", after });
    else if (before.key !== after.key || before.directory !== after.directory)
      changes.push({ kind: "changed", before, after });
  }
  for (const before of old?.values() ?? []) {
    if (current.has(before.collection)) continue;
    const collection = next.collections[before.collection];
    const retired = !collection || storageKind(collection) !== "records";
    changes.push({ kind: "removed", before, retired });
  }
  return changes;
}
