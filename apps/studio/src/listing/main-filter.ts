import type { FieldDefinition } from "@repo/definition";

import type { Collection } from "../shell/site.ts";

type Named = readonly [name: string, field: FieldDefinition];
export type Usable = Pick<Collection, "fields" | "filters">;

/** The choice that people look at first, such as the status, if it has few answers. */
export function mainFilter({ fields, filters }: Usable): Named | undefined {
  return Object.entries(fields).find(
    ([name, field]) =>
      filters.includes(name) && field.kind === "select" && !field.many && field.options.length <= 5,
  );
}
