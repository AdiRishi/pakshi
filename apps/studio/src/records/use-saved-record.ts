import { useQueryClient } from "@tanstack/react-query";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { saveOver } from "../saving/merge.ts";
import type { Collection } from "../shell/site.ts";
import { recordQuery, refreshRecords, type SavedRecord } from "./data.ts";
import { editable, useRecordForm } from "./use-record-form.ts";
import { words } from "./words.ts";

interface Options {
  collection: Collection;
  record: SavedRecord;
  onSaved?: () => void;
}

/** What staff can change in a record that is there, as a form that saves it over what it was. */
export function useSavedRecord({ collection: { name, fields }, record, onSaved }: Options) {
  const text = useWords(words);
  const client = useQueryClient();
  return useRecordForm({
    fields: editable(fields),
    saved: record.values,
    send: async (_, changes) => {
      const change = { collection: name, id: record.id, values: changes };
      const isSaved = await saveOver({
        saved: record.values,
        changes,
        version: record.version,
        send: (version) => api.call("records.change", { ...change, version }),
        readAgain: async () =>
          (await client.query({ ...recordQuery(name, record.id), staleTime: 0 })).record,
      });
      if (!isSaved) return { problem: text.changedMeanwhile };
      await refreshRecords(client);
      onSaved?.();
      return undefined;
    },
  });
}
