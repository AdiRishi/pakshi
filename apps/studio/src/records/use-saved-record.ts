import { useQueryClient } from "@tanstack/react-query";

import { useWords } from "../i18n/words.ts";
import type { Collection } from "../shell/site.ts";
import { refreshRecords, type SavedRecord } from "./data.ts";
import { useAttempt } from "./use-attempt.ts";
import { useChange } from "./use-change.ts";
import { changeable, useRecordForm } from "./use-record-form.ts";
import { words } from "./words.ts";

interface Options {
  collection: Collection;
  record: SavedRecord;
  onSaved?: () => void;
}

/** What staff can change in a record that is there, as a form that saves it over what it was. */
export function useSavedRecord({ collection, record, onSaved }: Options) {
  const text = useWords(words);
  const client = useQueryClient();
  const attempt = useAttempt(collection);
  const change = useChange(collection);
  return useRecordForm({
    fields: changeable(collection),
    saved: record.values,
    send: async (_, changes) => {
      const done = await attempt(record, () => change(record, changes));
      // The edits stay, and a message has said why they aren't saved.
      if (!done) return {};
      if (!done.value) return { problem: text.changedMeanwhile };
      await refreshRecords(client);
      onSaved?.();
      return undefined;
    },
  });
}
