import type { Fields, SiteDefinition } from "@repo/definition";
import type { Call } from "@repo/module/runtime";

import { staffCondition } from "../reading/scope.ts";
import type { ShownCollections } from "../schema/collections.ts";
import { isContent, type ShownCollection } from "../schema/layout.ts";
import { pointsInto } from "../titles/references.ts";
import { inheritsScopedTitle } from "../titles/title.ts";

export function activityRecords(collections: ShownCollections, site: SiteDefinition) {
  const { accounts } = site;
  const inherited = new Set(
    [...collections.values()]
      .filter((one) => inheritsScopedTitle(collections, one))
      .map((one) => one.name),
  );
  const protectedTitle = (name: string) =>
    !!site.collections[name]?.staffScope || inherited.has(name);
  // The log stores rendered text, including list item labels, without the original reference IDs.
  const derived = (fields: Fields) =>
    new Set(
      Object.entries(fields).flatMap(([key, field]) =>
        pointsInto({ [key]: field }, protectedTitle) ? [key] : [],
      ),
    );
  const personal = derived(accounts?.fields ?? {});
  const entries = new Map<string, Set<string>>();
  const scoped: ShownCollection[] = [];
  for (const collection of collections.values()) {
    const { name, definition } = collection;
    const fields = derived(definition.fields);
    if (fields.size) entries.set(name, fields);
    if (collection.staffScope) scoped.push(collection);
  }
  return {
    selections: (call: Call["Service"], bind: (value: string) => string) =>
      scoped.map((collection) => {
        const access = staffCondition(collection, { record: "e" }, call.staff, "read", bind);
        return {
          collection: collection.name,
          text: `SELECT e.id, e.deleted_at FROM ${collection.source} e WHERE e.held_until IS NULL AND ${access}`,
        };
      }),
    inherited: [...inherited],
    omitChange(kind: string | null, name: string, collection: string | null) {
      if (kind === "person") return personal.has(name);
      if (kind !== "entry" || !collection) return false;
      const fields = entries.get(collection);
      const source = collections.get(collection);
      if (!fields || !source) return false;
      // Content keys start with the language. Groups and lists continue after the field.
      const path = name.split(".", 2);
      const field = path[isContent(source.definition) ? 1 : 0];
      return field !== undefined && fields.has(field);
    },
  };
}
