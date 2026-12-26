import type { FieldDefinition, Where } from "@repo/definition";
import { isComparable, readTests, type Test } from "@repo/fields";
import type { Refusal } from "@repo/module/runtime";
import * as Result from "effect/Result";

import { isContent, type Collection } from "../schema/layout.ts";

const system = new Map<string, FieldDefinition>(
  Object.entries({
    id: { kind: "text" },
    version: { kind: "text" },
    createdAt: { kind: "datetime" },
    updatedAt: { kind: "datetime" },
    publishedAt: { kind: "datetime" },
    deletedAt: { kind: "datetime" },
    accountId: { kind: "text", optional: true },
    paymentId: { kind: "text", optional: true },
  } as const),
);

/** The names that a filter or an order can use. Lists, pictures and formatted text aren't there. */
export function comparable(collection: Collection, name: string): FieldDefinition | undefined {
  if (collection.system.get(name) !== undefined) return system.get(name);
  const field = collection.fields.get(name)?.field;
  return field && isComparable(field) ? field : undefined;
}

/** Reads a `where`, and refuses what would match by accident. */
export const readWhere = (
  collection: Collection,
  where: Where,
): Result.Result<readonly Test[], Refusal> =>
  readTests(
    {
      name: collection.name,
      language: collection.mainLanguage,
      names: [...collection.fields.keys(), "id"].filter((name) => comparable(collection, name)),
      fieldOf: (name) => comparable(collection, name),
    },
    where,
  );

/** A filter from the definition, which `prepare` has already checked. */
export const testsOf = (collection: Collection, where: Where) =>
  Result.getOrThrow(readWhere(collection, where));

/** Whether a field of content is hidden depends on others, and those can be hidden as well. */
export const showIfOf = (collection: Collection, name: string): Where | undefined =>
  isContent(collection.definition) ? collection.definition.showIf?.[name] : undefined;
