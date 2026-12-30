import { toast, type Action, type DoAction } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import type { Collection } from "../shell/site.ts";
import { canWith, refreshRecords, type SavedRecord } from "./data.ts";
import { useAttempt } from "./use-attempt.ts";
import { words } from "./words.ts";

/** What takes a record away, and what brings it back. `onGone` leaves its page. */
export function useDeleting(
  collection: Collection,
  record: SavedRecord,
  onGone: () => Promise<void>,
): readonly Action[] {
  const text = useWords(words);
  const client = useQueryClient();
  const attempt = useAttempt(collection);
  const { id, title, deletedAt, version } = record;
  const called = title || text.untitled;
  if (!canWith(collection, record).delete) return [];
  const seen = {
    collection: collection.name,
    id,
    ...(collection.staffScope !== undefined && { version }),
  };

  const remove = (forever: boolean) => async () => {
    const done = await attempt(record, () => api.call("records.delete", { ...seen, forever }));
    if (!done) return;
    toast.success(text.deletedNow(called));
    await onGone();
    await refreshRecords(client);
  };
  if (deletedAt === null) {
    return [
      {
        label: text.delete,
        onAction: remove(false),
        asks: {
          kind: "delete",
          question: text.deleteTitle(called),
          consequence: text.deleteWhy,
          confirm: text.delete,
        },
      },
    ];
  }
  const back: DoAction = {
    label: text.bringBack,
    onAction: async () => {
      const done = await attempt(record, () => api.call("records.bring_back", seen));
      if (!done) return;
      toast.success(text.isBack);
      await refreshRecords(client);
    },
  };
  return [
    back,
    {
      label: text.erase,
      onAction: remove(true),
      asks: {
        kind: "delete",
        question: text.eraseTitle(called),
        consequence: text.eraseWhy,
        confirm: text.erase,
      },
    },
  ];
}
