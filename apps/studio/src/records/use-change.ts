import { useQueryClient } from "@tanstack/react-query";

import { api } from "../api.ts";
import type { Values } from "../fields/values.ts";
import { saveOver } from "../saving/merge.ts";
import type { Collection } from "../shell/site.ts";
import { recordQuery, type SavedRecord } from "./data.ts";

/**
 * Changes a record, also over what a colleague changed in its other fields meanwhile. It gives
 * nothing if both changed the same field.
 */
export function useChange({ name, staffScope }: Collection) {
  const client = useQueryClient();
  return async (
    { id, version, values }: Pick<SavedRecord, "id" | "version" | "values">,
    changes: Values,
  ) => {
    let changed: SavedRecord | undefined;
    await saveOver({
      saved: values,
      changes,
      version,
      send: async (seen) => {
        changed = await api.call("records.change", {
          collection: name,
          id,
          version: seen,
          values: changes,
        });
        return changed;
      },
      readAgain: async () =>
        (await client.query({ ...recordQuery(name, id), staleTime: 0 })).record,
      // Nobody has seen what they would change in a record that was transferred.
      isStill: (theirs) =>
        staffScope === undefined || theirs.values[staffScope] === values[staffScope],
    });
    return changed;
  };
}
