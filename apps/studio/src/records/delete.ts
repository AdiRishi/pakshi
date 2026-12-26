import { toast, type Action, type DoAction } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import type { Collection } from "../shell/site.ts";
import { refreshRecords, type SavedRecord } from "./data.ts";
import { words } from "./words.ts";

/** What takes a record away, and what brings it back. `onGone` leaves its page. */
export function useDeleting(
  { name: collection, can }: Collection,
  { id, title, deletedAt }: SavedRecord,
  onGone: () => Promise<void>,
): readonly Action[] {
  const text = useWords(words);
  const client = useQueryClient();
  const called = title || text.untitled;
  if (!can.delete) return [];

  const remove = (forever: boolean) => async () => {
    await api.call("records.delete", { collection, id, forever });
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
      await api.call("records.bring_back", { collection, id });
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
