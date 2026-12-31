import { StaffRefusal } from "@repo/staff-client";
import { toast } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";

import { useWords } from "../i18n/words.ts";
import type { Collection } from "../shell/site.ts";
import { recordQuery, refreshAccess, type SavedRecord } from "./data.ts";
import { words } from "./words.ts";

type Seen = Pick<SavedRecord, "id" | "version" | "actions" | "can">;

const standing = ({ version, actions, can }: Seen) => JSON.stringify([version, actions, can]);

/** The record, or the place for a new one, isn't theirs any more. */
export const isLost = ({ code }: StaffRefusal) => code === "not_found" || code === "not_allowed";

/**
 * Does something to a record as somebody sees it. In a scoped collection, a refusal can mean that
 * the record or their access has changed. Then it reads everything again, says so and gives
 * nothing. Any other refusal is thrown.
 */
export function useAttempt({ name, staffScope }: Collection) {
  const text = useWords(words);
  const client = useQueryClient();
  return async <Value>(seen: Seen, work: () => Promise<Value>) => {
    try {
      return { value: await work() };
    } catch (error) {
      const isStale =
        error instanceof StaffRefusal && (error.code === "condition" || isLost(error));
      if (staffScope === undefined || !isStale) throw error;
      let now: SavedRecord | undefined;
      try {
        ({ record: now } = await client.query({ ...recordQuery(name, seen.id), staleTime: 0 }));
      } catch (failed) {
        if (!(failed instanceof StaffRefusal && isLost(failed))) throw error;
      }
      if (now && standing(now) === standing(seen)) throw error;
      toast.error(text.accessChanged);
      await refreshAccess(client);
      return undefined;
    }
  };
}
