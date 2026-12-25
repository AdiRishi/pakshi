import type { FieldDefinition } from "@repo/definition";

import type { Collection } from "../shell/site.ts";

export type Usable = Pick<Collection, "fields" | "filters" | "waiting">;
type Named = readonly [name: string, field: Extract<FieldDefinition, { kind: "select" }>];

/**
 * The choice that people look at first: the one that says what waits for them, or else the first
 * with few answers, such as a status.
 */
export function mainFilter({ fields, filters, waiting }: Usable): Named | undefined {
  const choices = Object.entries(fields).flatMap(([name, field]): Named[] =>
    field.kind === "select" && !field.many && filters.includes(name) ? [[name, field]] : [],
  );
  return (
    choices.find(([name]) => waiting && name in waiting) ??
    choices.find(([, { options }]) => options.length <= 5)
  );
}
